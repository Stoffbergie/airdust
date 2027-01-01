// @effect-diagnostics globalTimers:off globalDate:off
import { noteChatProblem } from "../adapters/chatReach.ts";
import { readChatAgain } from "../adapters/chatReading.ts";
import { asRecord } from "../adapters/jsonValue.ts";
import { hasSentCopy, hasSentCopyByMessageId } from "../adapters/mail/mailEnvelopeLookup.ts";
import { messageIdForms } from "../adapters/mail/mailIdentity.ts";
import type { MailScriptRunner } from "../adapters/mail/mailScripting.ts";
import { UncertainMeetingCheck } from "../adapters/teams/teamsMeetingCheck.ts";
import { sqlGet } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { settleDoubtfulEvent } from "./heldMeeting.ts";
import { readMailOutbox } from "./mailInOutbox.ts";
import { CHAT_KINDS } from "./outboxItemActions.ts";
import {
  type DoubtfulRow,
  readDoubtful,
  readLastTryAt,
  settleMissing,
  tryMissingMeetingsAgain,
} from "./quietTries.ts";
import { reconcileUncertainMailOutbox } from "./reconcileUncertainMail.ts";
import { isMail } from "./waitingMail.ts";

const FIRST_LOOK_MS = 4000;
const LONGEST_GAP_MS = 60 * 60_000;
/** An app can take a moment to show what it took, so a missing message is only believed after this. */
const CHAT_SHOWS_WITHIN_MS = 10_000;
/** WhatsApp on this Mac can still send what it was given a while ago. */
const WHATSAPP_SHOWS_WITHIN_MS = 60 * 60_000;
/** Mail can put its copy in Sent long after the mail went out. */
const MAIL_SHOWS_WITHIN_MS = 60 * 60_000;
/** After this, Mail is not opened any more to ask about one mail. Sent is still looked in. */
const ASK_MAIL_WITHIN_MS = 24 * 60 * 60_000;
const EVENT_SHOWS_WITHIN_MS = 30_000;
/** How long before its end a try can have arrived, also when the clock of this Mac is ahead. */
const TRY_MARGIN_MS = 5 * 60_000;

type Look = "settled" | "missing" | "unclear";

interface DoubtSettlerOptions {
  readonly store: StoreDb;
  readonly runner: MailScriptRunner;
  readonly isOffline: () => boolean;
  readonly onChanged: () => void;
}

/** How often a try was looked for, and whether Mail had it in its Outbox. */
interface Search {
  dueAt: number;
  gapMs: number;
  wasInOutbox?: boolean | undefined;
}

/** Names one try to send something. A later try of the same message starts over. */
const nameTry = (row: DoubtfulRow) => `${row.id}@${String(row.updated_at)}`;

/** Whether WhatsApp took it for a chat that it does not show, where nobody but the person can look. */
const isOutOfSight = (handedOver: unknown): boolean =>
  asRecord(handedOver)["isOutOfSight"] === true;

const listDoubtful = (store: StoreDb) =>
  readDoubtful(
    store,
    `state = 'uncertain' AND kind NOT LIKE 'teams_meeting_%'
       AND account_id IN (SELECT id FROM accounts WHERE enabled = 1)`,
  );

function isStillDoubtful(store: StoreDb, { id, updated_at: updatedAt }: DoubtfulRow): boolean {
  const sql = `SELECT 1 FROM outbox WHERE id = ? AND state = 'uncertain' AND updated_at = ?`;
  return sqlGet(store.db, sql, id, updatedAt) !== undefined;
}

/**
 * Finds out quietly what became of everything that was sent without a clear answer. What arrived
 * counts as sent, what is missing goes out again a few times, and what nobody can tell is never
 * sent again. Every account is looked at by itself, so a slow one holds up no other.
 */
export class DoubtSettler {
  private readonly options: DoubtSettlerOptions;
  private readonly meetings = new UncertainMeetingCheck();
  private readonly busyAccounts = new Set<string>();
  private readonly searches = new Map<string, Search>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private isStopped = false;

  constructor(options: DoubtSettlerOptions) {
    this.options = options;
  }

  start(): void {
    const { store, onChanged } = this.options;
    if (this.isStopped) return;
    if (reconcileUncertainMailOutbox(store, hasSentCopyByMessageId) > 0) onChanged();
    if (!this.canGoOn()) return;
    const rows = listDoubtful(store);
    const tries = new Set(rows.map(nameTry));
    for (const name of this.searches.keys()) if (!tries.has(name)) this.searches.delete(name);
    for (const accountId of new Set(rows.map((row) => row.account_id))) {
      void this.lookAtAccount(
        accountId,
        rows.filter((row) => row.account_id === accountId),
      );
    }
    void this.lookAtMeetings();
    this.planNextLook();
  }

  stop(): void {
    this.isStopped = true;
    clearTimeout(this.timer);
  }

  private canGoOn(): boolean {
    return !this.isStopped && !this.options.isOffline();
  }

  private searchFor(row: DoubtfulRow): Search {
    const name = nameTry(row);
    const known = this.searches.get(name);
    if (known !== undefined) return known;
    const search = { dueAt: row.updated_at + FIRST_LOOK_MS, gapMs: FIRST_LOOK_MS };
    this.searches.set(name, search);
    return search;
  }

  private planNextLook(): void {
    clearTimeout(this.timer);
    const dueTimes = [...this.searches.values()].map(({ dueAt }) => dueAt);
    if (dueTimes.length === 0 || this.isStopped) return;
    const waitMs = Math.max(FIRST_LOOK_MS / 4, Math.min(...dueTimes) - Date.now());
    this.timer = setTimeout(() => this.start(), waitMs);
    this.timer.unref();
  }

  private async lookAtAccount(accountId: string, rows: Array<DoubtfulRow>): Promise<void> {
    const due = rows.filter((row) => this.searchFor(row).dueAt <= Date.now());
    if (due.length === 0 || this.busyAccounts.has(accountId)) return;
    this.busyAccounts.add(accountId);
    try {
      for (const row of due) {
        if (!this.canGoOn()) return;
        await this.lookFor(row);
      }
    } catch (err) {
      process.stderr.write(`[airdustd] could not look for a sent message: ${String(err)}\n`);
    } finally {
      this.busyAccounts.delete(accountId);
      this.planNextLook();
    }
  }

  private async lookFor(row: DoubtfulRow): Promise<void> {
    const { store, onChanged } = this.options;
    const before = store.revision;
    const search = this.searchFor(row);
    search.gapMs = Math.min(LONGEST_GAP_MS, search.gapMs * 2);
    search.dueAt = Date.now() + search.gapMs;
    const look = await this.look(row, search);
    if (!this.canGoOn()) return;
    if (look === "missing") settleMissing(store, row);
    if (store.revision !== before) onChanged();
  }

  private look(row: DoubtfulRow, search: Search): Promise<Look> | Look {
    if (CHAT_KINDS.has(row.kind)) return this.lookInChat(row);
    if (typeof row.payload["messageId"] === "string" && this.wasHandedToMail(row)) {
      return this.lookInMail(row, row.payload["messageId"], search);
    }
    return this.lookInCalendar(row);
  }

  /**
   * Invites that are left to send go out now. What the calendar does not show is not saved again by
   * itself, as it can be behind, and the organizer would hear of an answer twice.
   */
  private lookInCalendar({ id, updated_at: updatedAt }: DoubtfulRow): Look {
    const { store } = this.options;
    if (Date.now() - updatedAt < EVENT_SHOWS_WITHIN_MS) return "unclear";
    settleDoubtfulEvent(store, id);
    for (const missing of readDoubtful(
      store,
      `id = ? AND state = 'failed' AND provider_ref IS NULL`,
      id,
    )) {
      settleMissing(store, missing);
    }
    return "settled";
  }

  /** An invite by mail is only in the calendar until its mail was written. */
  private wasHandedToMail({ kind, payload }: DoubtfulRow): boolean {
    return isMail(kind, payload) && (!kind.startsWith("mail_meeting_") || "mail" in payload);
  }

  /** Reading the conversation again settles a message that is in it. */
  private async lookInChat(row: DoubtfulRow): Promise<Look> {
    const { store } = this.options;
    const { channelId, parentId, handedOver } = row.payload;
    if (typeof channelId !== "string" || isOutOfSight(handedOver)) return "unclear";
    const startedAt = Date.now();
    const thread = typeof parentId === "string" ? parentId : undefined;
    let completeFromMs: number;
    try {
      ({ completeFromMs } = await readChatAgain(store, channelId, thread));
    } catch (err) {
      noteChatProblem(row.account_id, err);
      return "unclear";
    }
    if (!isStillDoubtful(store, row)) return "settled";
    const isWholeRead = completeFromMs <= readLastTryAt(row) - TRY_MARGIN_MS;
    const isWhatsapp = row.account_id.startsWith("whatsapp:");
    const showsWithinMs = isWhatsapp ? WHATSAPP_SHOWS_WITHIN_MS : CHAT_SHOWS_WITHIN_MS;
    const hadTime = startedAt - row.updated_at >= showsWithinMs;
    return isWholeRead && hadTime ? "missing" : "unclear";
  }

  /**
   * Sent can be behind, so a mail that is in neither place only counts as missing after an hour. It
   * then says that it was not sent, and only the person sends it again. One that left the Outbox
   * was taken by the mail server.
   */
  private async lookInMail(row: DoubtfulRow, messageId: string, search: Search): Promise<Look> {
    const { store, runner } = this.options;
    const ageMs = Date.now() - row.updated_at;
    if (ageMs > ASK_MAIL_WITHIN_MS) return "unclear";
    const isCurrent = () => this.canGoOn() && isStillDoubtful(store, row);
    const waiting = await readMailOutbox(runner, isCurrent);
    if (waiting === undefined) return "unclear";
    if (waiting.has(messageIdForms(messageId)[0])) {
      search.wasInOutbox = true;
      return "unclear";
    }
    reconcileUncertainMailOutbox(store, hasSentCopyByMessageId);
    if (!isStillDoubtful(store, row)) return "settled";
    if (search.wasInOutbox === true || ageMs < MAIL_SHOWS_WITHIN_MS) return "unclear";
    return hasSentCopy(messageId, row.account_id) === false ? "missing" : "unclear";
  }

  /**
   * Only what became of these meetings counts as a change. Telling the window about something else
   * changes the store as well, and would have this look again without end.
   */
  private async lookAtMeetings(): Promise<void> {
    const { store, onChanged } = this.options;
    const asked = readDoubtful(store, `state = 'uncertain' AND kind LIKE 'teams_meeting_%'`);
    if (asked.length === 0) return;
    try {
      await this.meetings.run(store);
      if (!this.canGoOn()) return;
      tryMissingMeetingsAgain(store, new Set(asked.map(({ id }) => id)));
      if (asked.some((row) => !isStillDoubtful(store, row))) onChanged();
    } catch (err) {
      process.stderr.write(`[airdustd] could not check sent meetings: ${String(err)}\n`);
    }
  }
}
