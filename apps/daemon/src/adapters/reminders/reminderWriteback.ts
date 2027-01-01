// @effect-diagnostics nodeBuiltinImport:off globalDate:off globalTimers:off
import * as NodeTimersPromises from "node:timers/promises";

import type { ReminderChangeResult } from "@airdust/contracts";
import { KnownFailure, toFailure } from "@airdust/shared/knownFailure";

import { findSentChatItemId } from "../../outbox/chatOutboxReconcile.ts";
import { followReminder } from "../../store/noteTasks.ts";
import { sqlGet } from "../../store/queryRows.ts";
import { resolveDueTime } from "../../store/reminderDue.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import {
  linkReminder,
  type ReminderLink,
  resolveReminderLink,
} from "../../store/storedReminderLinks.ts";
import { removeStoredRows } from "../storedFolders.ts";
import { reportSyncError } from "../syncAllProviders.ts";
import { isMadeUpReminderId, type ReminddRecord } from "./reminddReader.ts";
import {
  askForReminderAccess,
  createReminder,
  type NewReminder,
  readReminderAccess,
  type ReminderHelperResult,
  writeReminder,
} from "./reminderHelper.ts";
import {
  addReminderRemoval,
  cancelReminderRemoval,
  claimDueReminderRemoval,
  failReminderRemoval,
  isReminderRemoved,
  markReminderRemoved,
  nextReminderRemovalAt,
  releaseReminderRemovals,
  type ReminderRemoval,
} from "./reminderRemovals.ts";
import { loadStoredReminder } from "./storedReminder.ts";
import { showReminderFromCopy, syncRemindersFromDisk } from "./syncReminders.ts";

/** Longer than the undo toast stays up, so an undo the user can see always wins. */
const REMOVE_DELAY_MS = 10_000;
const READ_BACK_TRIES = 6;
const READ_BACK_GAP_MS = 250;

const ACCESS_NOT_ASKED = "reminders_access_not_asked";

const NO_ANSWER =
  "Apple Reminders did not answer in time. Check the reminder before you try again.";

const FAILURE_MESSAGES: Record<string, string> = {
  [ACCESS_NOT_ASKED]: "macOS does not let Airdust use Reminders yet",
  reminders_permission_denied:
    "macOS does not let Airdust use Reminders. Allow it in System Settings, under Privacy & Security, Reminders.",
  reminder_not_found: "This reminder is no longer in Apple Reminders",
  reminder_changed: "This reminder was changed in Apple Reminders. Check it and try again.",
  reminder_not_writable: "This list cannot be changed",
  helper_timeout: NO_ANSWER,
};

/** What a person asked for: a tick, another time, or both. */
interface AskedChange {
  readonly isCompleted?: boolean | undefined;
  readonly dueMs?: number | undefined;
}

/** The reminder a person acted on, with the title their window showed. */
interface ShownReminder {
  readonly id: string;
  readonly title: string;
}

function toRefusal(result: ReminderHelperResult): Error {
  const { error = "" } = result;
  const isUnreadable = error === "invalid_response";
  const fallback = isUnreadable ? NO_ANSWER : "Apple Reminders did not accept this change";
  return toFailure(FAILURE_MESSAGES[error], fallback);
}

/**
 * Changes Apple Reminders first and then reads the result back, so what Airdust shows is always
 * what Reminders holds. A deleted reminder is hidden at once and deleted when undo is over.
 */
export class ReminderWriteback {
  private readonly store: StoreDb;
  private readonly onNotify: () => void;
  private chain: Promise<unknown> = Promise.resolve();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private closed = false;

  constructor(args: { readonly store: StoreDb; readonly onNotify: () => void }) {
    this.store = args.store;
    this.onNotify = args.onNotify;
    releaseReminderRemovals(this.store);
    this.schedule();
  }

  /** Adds a reminder, and remembers the message or note it was made from. */
  create(reminder: NewReminder, fromItemId: string | undefined): Promise<string | undefined> {
    return this.enqueue(async () => {
      this.requireAllowed();
      const link = fromItemId === undefined ? undefined : this.resolveLink(fromItemId);
      const result = await createReminder(reminder);
      if (result.error === ACCESS_NOT_ASKED) return undefined;
      if (!result.ok || result.reminderId === undefined) {
        this.readFromDisk();
        throw toRefusal(result);
      }
      const newId = result.reminderId;
      if (link !== undefined) {
        const itemId = findSentChatItemId(this.store, link.itemId) ?? link.itemId;
        linkReminder(this.store, newId, { ...link, itemId });
      }
      await this.readBack(() => this.readRevision(newId) !== undefined);
      return newId;
    });
  }

  /**
   * Ticks a reminder off or back on, or moves it to another time. Changes nothing and says so when
   * macOS never asked the person for access, because only they may bring that question up.
   */
  change(shown: ShownReminder, change: AskedChange): Promise<ReminderChangeResult> {
    return this.enqueue(async () => {
      this.requireAllowed();
      if (isReminderRemoved(this.store, shown.id)) return { state: "removed" };
      const before = this.requireReminder(shown);
      const revisionBefore = this.readRevision(shown.id);
      const result = await writeReminder("update", {
        reminderId: shown.id,
        expectedTitle: shown.title,
        ...change,
      });
      if (result.error === ACCESS_NOT_ASKED) return { state: "needs_access" };
      if (!result.ok) {
        this.readFromDisk();
        throw toRefusal(result);
      }
      const isReadBack = () =>
        this.readRevision(shown.id) !== revisionBefore || this.isAlreadySo(shown.id, change);
      const hasArrived = () => isReadBack() && this.hasTicked(before, change.isCompleted);
      await this.readBack(hasArrived);
      if (isReminderRemoved(this.store, shown.id)) return { state: "removed" };
      const reminder = loadStoredReminder(this.store, shown.id);
      if (reminder === undefined || !hasArrived()) return { state: "changed" };
      const { completed, due } = reminder;
      return {
        state: "changed",
        readBack: {
          isCompleted: completed,
          dueAt: due === undefined ? undefined : resolveDueTime(due),
          isAllDay: due?.isAllDay === true,
        },
      };
    });
  }

  /** Hides a reminder and deletes it once undo is over, if macOS lets Airdust do that at all. */
  async remove(shown: ShownReminder): Promise<"changed" | "needs_access"> {
    this.requireAllowed();
    this.requireReminder(shown);
    const access = await readReminderAccess();
    if (access.error === ACCESS_NOT_ASKED) return "needs_access";
    if (!access.ok) throw toRefusal(access);
    const copy = this.requireReminder(shown);
    this.store.transaction(() => {
      addReminderRemoval(this.store, {
        reminderId: shown.id,
        title: shown.title,
        removeAt: Date.now() + REMOVE_DELAY_MS,
        copy,
      });
      removeStoredRows(this.store, "reminders_index", [shown.id]);
      this.store.db.prepare(`DELETE FROM inbox_items WHERE id = ?`).run(`rem-${shown.id}`);
      this.store.bumpRevision();
    });
    this.schedule();
    return "changed";
  }

  /** Brings a deleted reminder back. Returns false once Apple Reminders is deleting it. */
  restore(reminderId: string): boolean {
    const removal = cancelReminderRemoval(this.store, reminderId);
    if (removal === undefined) return false;
    this.showAgain(removal.copy);
    return true;
  }

  /** Lets macOS ask the person for access, after they chose to allow changes here. */
  async askForAccess(): Promise<void> {
    this.requireAllowed();
    const result = await askForReminderAccess();
    if (!result.ok) throw toRefusal(result);
  }

  dispose(): void {
    this.closed = true;
    clearTimeout(this.timer);
  }

  /** Resolves a message that may have been sent, and so got another id, since it was on screen. */
  private resolveLink(shownId: string): ReminderLink | undefined {
    return resolveReminderLink(this.store.db, findSentChatItemId(this.store, shownId) ?? shownId);
  }

  private requireAllowed(): void {
    if (!this.store.safety.allowReminderChanges) {
      throw new KnownFailure("Airdust is not allowed to change Apple Reminders yet");
    }
  }

  /** Finds the reminder, and refuses when it is no longer the one the person was looking at. */
  private requireReminder(shown: ShownReminder): ReminddRecord {
    if (isMadeUpReminderId(shown.id)) {
      throw new KnownFailure(
        "Airdust cannot change this reminder yet. Change it in Apple Reminders",
      );
    }
    const reminder = loadStoredReminder(this.store, shown.id);
    if (reminder === undefined) throw new KnownFailure(FAILURE_MESSAGES["reminder_not_found"]);
    if (reminder.title !== shown.title)
      throw new KnownFailure(FAILURE_MESSAGES["reminder_changed"]);
    return reminder;
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const next = this.chain.then(task);
    this.chain = next.catch(() => undefined);
    return next;
  }

  /** Returns whether everything in Apple Reminders could be read. */
  private readFromDisk(): boolean {
    if (this.closed) return false;
    try {
      syncRemindersFromDisk(this.store);
      return true;
    } catch (err) {
      reportSyncError("reminders", err);
      return false;
    }
  }

  /** Shows a reminder that was hidden, from the copy kept of it when it cannot be read again. */
  private showAgain(copy: ReminddRecord): void {
    const hasRead = this.readFromDisk();
    if (hasRead || this.readRevision(copy.id) !== undefined) return;
    showReminderFromCopy(this.store, copy);
  }

  /** Whether Apple Reminders holds exactly what was asked, which it may have done all along. */
  private isAlreadySo(reminderId: string, { isCompleted, dueMs }: AskedChange): boolean {
    const now = loadStoredReminder(this.store, reminderId);
    if (now === undefined) return false;
    const isDueThen = now.due?.dueAt === dueMs && now.due?.isAllDay !== true;
    return (
      (isCompleted === undefined || now.completed === isCompleted) &&
      (dueMs === undefined || isDueThen)
    );
  }

  /**
   * Whether a tick has arrived, and not only another change made at the same time. A repeating
   * reminder answers a tick with its next date.
   */
  private hasTicked(before: ReminddRecord, isCompleted: boolean | undefined): boolean {
    const now = loadStoredReminder(this.store, before.id);
    if (isCompleted === undefined || now === undefined) return true;
    return now.completed === isCompleted || now.due?.dueAt !== before.due?.dueAt;
  }

  private readRevision(reminderId: string): string | undefined {
    return sqlGet<{ readonly provider_rev: string }>(
      this.store.db,
      `SELECT provider_rev FROM reminders_index WHERE id = ?`,
      reminderId,
    )?.provider_rev;
  }

  /** Reads until a change has reached the store that Reminders keeps, which can take a moment. */
  private async readBack(hasArrived: () => boolean): Promise<void> {
    for (let attempt = 1; attempt <= READ_BACK_TRIES; attempt += 1) {
      this.readFromDisk();
      if (this.closed || hasArrived()) return;
      await NodeTimersPromises.setTimeout(READ_BACK_GAP_MS);
    }
  }

  private schedule(): void {
    if (this.closed) return;
    clearTimeout(this.timer);
    const nextAt = nextReminderRemovalAt(this.store);
    if (nextAt === undefined) return;
    const waitMs = Math.max(0, nextAt - Date.now());
    this.timer = setTimeout(() => {
      void this.enqueue(() => this.removeDue())
        .catch((err: unknown) => reportSyncError("reminders", err))
        .then(() => this.schedule());
    }, waitMs);
    this.timer.unref();
  }

  private async removeDue(): Promise<void> {
    if (this.closed) return;
    const due = claimDueReminderRemoval(this.store, Date.now());
    if (due === undefined) return;
    const failure = await this.deleteFromReminders(due);
    if (this.closed) return;
    if (failure === undefined) {
      const { reminderId } = due;
      markReminderRemoved(this.store, reminderId);
      followReminder(this.store, { reminderId, isDone: false, isDeleted: true }, Date.now());
      this.onNotify();
      return;
    }
    failReminderRemoval(this.store, due.reminderId, failure);
    this.showAgain(due.copy);
    this.onNotify();
  }

  /** Returns why the reminder is still there, or nothing once it is gone. */
  private async deleteFromReminders(due: ReminderRemoval): Promise<string | undefined> {
    if (!this.store.safety.allowReminderChanges) {
      return "Changing Apple Reminders was turned off";
    }
    const result = await writeReminder("delete", {
      reminderId: due.reminderId,
      expectedTitle: due.title,
    });
    const isGone = result.ok || result.error === "reminder_not_found";
    return isGone ? undefined : toRefusal(result).message;
  }
}

/** The writer of each store that has real accounts. */
const writebacks = new WeakMap<StoreDb, ReminderWriteback>();

/** Gets ready to change Apple Reminders, and answers with how to stop. */
export function startReminderWriteback(store: StoreDb, onNotify: () => void): () => void {
  const writeback = new ReminderWriteback({ store, onNotify });
  writebacks.set(store, writeback);
  return () => writeback.dispose();
}

/** Finds what changes Apple Reminders, which sample data does not have. */
export function findReminderWriteback(store: StoreDb): ReminderWriteback | undefined {
  return writebacks.get(store);
}
