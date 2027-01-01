// @effect-diagnostics globalDate:off
import { useEffect, useMemo, useRef, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { ReminderChangeResult } from "@airdust/contracts";

import { tell } from "../../window/headerNotices.ts";
import { showFailure } from "../../window/notices.ts";
import { readShownList, showRowNotice } from "../../window/rowNotices.ts";
import type { ReminderSummaryView } from "../../workspace/workspaceTypes.ts";
import { formatReminderTime, type ShownClock } from "./reminderLabels.ts";
import { useAskedValues } from "./useAskedValues.ts";

/** What a person asks of a reminder. */
export type ReminderChange =
  | { readonly completed: boolean }
  | { readonly dueAt: number; readonly isAllDay: false };

interface ReminderChangeOptions {
  readonly reminders: ReadonlyArray<ReminderSummaryView>;
  readonly tools: {
    readonly clock: ShownClock;
    /** Whether the person allowed changes to Apple Reminders. */
    readonly isChangeAllowed: boolean;
    /** Asks the person to allow them. Returns whether they did. */
    readonly onAllowChanges: () => Promise<boolean>;
    readonly onRefresh: () => Promise<void>;
    readonly whenCurrent: () => Promise<void>;
  };
  /** Runs before a delete starts; returns what to do once the delete is accepted. */
  readonly prepareRemove?: ((reminderId: string) => () => void) | undefined;
  /** Runs when Undo is clicked; returns what to do once the reminder is back. */
  readonly prepareRestore?: (() => (reminderId: string) => void) | undefined;
  /** Keeps a reminder in place while a tick is in flight, and releases it on refusal or untick. */
  readonly onHoldInPlace?: ((reminderId: string, isHeld: boolean) => void) | undefined;
  /** Called before a tick/untick starts; returns what to run once Apple Reminders confirms it. */
  readonly prepareCompleted?:
    | ((reminderId: string, isCompleted: boolean) => () => void)
    | undefined;
  /** Called once Apple Reminders confirms a tick or untick as asked. */
  readonly onCompleted?: ((reminderId: string, isCompleted: boolean) => void) | undefined;
}

type ReadBack = ReminderChangeResult["readBack"];

const MAX_TRACKED_CHANGES = 200;
let changeRequestSeq = 0;
const newestChangeSeqByKey = new Map<string, number>();

function recordNewestChangeSeq(key: string, seq: number): void {
  newestChangeSeqByKey.delete(key);
  newestChangeSeqByKey.set(key, seq);
  while (newestChangeSeqByKey.size > MAX_TRACKED_CHANGES) {
    const oldest = newestChangeSeqByKey.keys().next().value;
    if (oldest === undefined) break;
    newestChangeSeqByKey.delete(oldest);
  }
}

function isAsAsked(change: ReminderChange, readBack: ReadBack): boolean {
  if (readBack === undefined) return false;
  return !("completed" in change) || change.completed === readBack.isCompleted;
}

/** Says what Apple Reminders holds when that is something else than what was asked. */
function tellSurprise(before: ReminderSummaryView, readBack: ReadBack, clock: ShownClock) {
  if (readBack === undefined) {
    tell("Apple Reminders does not show this change yet");
    return;
  }
  if (readBack.isCompleted) {
    tell("Apple Reminders still shows this one as done");
    return;
  }
  const { dueAt, isAllDay } = readBack;
  const isRepeated = dueAt !== undefined && before.dueAt !== undefined && dueAt > before.dueAt;
  tell(
    isRepeated
      ? `Done. It comes back ${formatReminderTime({ dueAt, isAllDay }, clock)}`
      : "Apple Reminders did not tick this one off",
  );
}

/** Offers to allow changes, and does what was asked once the person has. */
function offerAccess(
  options: ReminderChangeOptions,
  asked: {
    /** A later question with the same id takes the place of this one. */
    readonly id: string;
    readonly question: string;
    readonly isAllowed: boolean;
    readonly retry: () => void;
  },
): void {
  const { id, question, isAllowed, retry } = asked;
  const allow = async () => {
    try {
      if (!isAllowed && !(await options.tools.onAllowChanges())) return;
      await callDaemonRpc("reminders.askForAccess", {});
      retry();
    } catch (err) {
      showFailure(err, "Apple Reminders is still closed to Airdust");
    }
  };
  tell(question, {
    id,
    action: { label: "Allow", onAction: () => void allow() },
  });
}

async function restoreReminder(
  reminderId: string,
  options: ReminderChangeOptions,
  onRestored: ((id: string) => void) | undefined,
): Promise<boolean> {
  try {
    const { ok } = await callDaemonRpc<{ readonly ok: boolean }>("reminders.restore", {
      id: reminderId,
    });
    await options.tools.onRefresh();
    if (ok) onRestored?.(reminderId);
    else tell("Apple Reminders already deleted this one");
    return true;
  } catch (err) {
    showFailure(err, "This reminder could not be brought back");
    return false;
  }
}

async function removeReminder(
  reminder: ReminderSummaryView,
  options: ReminderChangeOptions,
): Promise<"done" | "needs_access"> {
  const { id, title } = reminder;
  const list = readShownList(id);
  const finishRemove = options.prepareRemove?.(id);
  try {
    const { state } = await callDaemonRpc<{ readonly state: string }>("reminders.remove", {
      id,
      title,
    });
    if (state === "needs_access") return "needs_access";
    finishRemove?.();
    showRowNotice({
      item: list?.rows.find((row) => row.id === id) ?? reminder,
      name: title,
      text: "Reminder deleted",
      list,
      undo: () => restoreReminder(id, options, options.prepareRestore?.()),
    });
    await options.tools.onRefresh();
  } catch (err) {
    showFailure(err, "This reminder was not deleted");
  }
  return "done";
}

async function sendChange(
  reminder: ReminderSummaryView,
  change: ReminderChange,
  options: ReminderChangeOptions,
  onConfirmed?: () => void,
): Promise<"done" | "needs_access" | "failed"> {
  try {
    const result = await callDaemonRpc<ReminderChangeResult>("reminders.change", {
      id: reminder.id,
      title: reminder.title,
      ...("completed" in change ? { isCompleted: change.completed } : { dueAt: change.dueAt }),
    });
    if (result.state === "needs_access") return "needs_access";
    if (result.state === "removed") return "done";
    if (isAsAsked(change, result.readBack)) {
      onConfirmed?.();
      await options.tools.whenCurrent();
      return "done";
    }
    await options.tools.onRefresh();
    tellSurprise(reminder, result.readBack, options.tools.clock);
    return "done";
  } catch (err) {
    showFailure(err, "Apple Reminders did not accept this change");
    return "failed";
  }
}

function describeShown(change: ReminderChange): Partial<ReminderSummaryView> {
  if (!("completed" in change)) return change;
  return { completed: change.completed, completedAt: change.completed ? Date.now() : undefined };
}

function useLatestRef<T>(value: T) {
  const ref = useRef(value);
  useEffect(() => {
    ref.current = value;
  }, [value]);
  return ref;
}

function withLiveCallbacks(
  options: ReminderChangeOptions,
  optionsRef: { readonly current: ReminderChangeOptions },
): ReminderChangeOptions {
  return {
    ...options,
    prepareRemove: (id) => optionsRef.current.prepareRemove?.(id) ?? (() => undefined),
    prepareRestore: () => optionsRef.current.prepareRestore?.() ?? (() => undefined),
  };
}

async function runReminderChange(run: {
  readonly reminder: ReminderSummaryView;
  readonly wanted: ReminderChange;
  readonly options: ReminderChangeOptions;
  readonly optionsRef: { readonly current: ReminderChangeOptions };
  readonly ask: ReturnType<typeof useAskedValues<ReminderSummaryView>>["ask"];
  readonly isNewest: () => boolean;
  readonly finishCompleted: (() => void) | undefined;
}): Promise<"done" | "needs_access" | "failed"> {
  const { reminder, wanted, options, optionsRef, ask, isNewest, finishCompleted } = run;
  const isTicking = "completed" in wanted && wanted.completed;
  if (isTicking) optionsRef.current.onHoldInPlace?.(reminder.id, true);
  let wasConfirmed = false;
  const giveWay = ask(reminder.id, describeShown(wanted));
  const outcome = await sendChange(reminder, wanted, options, () => {
    wasConfirmed = true;
    if ("completed" in wanted && isNewest()) {
      finishCompleted?.();
      optionsRef.current.onCompleted?.(reminder.id, wanted.completed);
    }
  });
  giveWay();
  if ("completed" in wanted && isNewest()) {
    const shouldRelease = wanted.completed ? !wasConfirmed : wasConfirmed;
    if (shouldRelease) optionsRef.current.onHoldInPlace?.(reminder.id, false);
  }
  return outcome;
}

async function performReminderChange(args: {
  readonly reminder: ReminderSummaryView;
  readonly wanted: ReminderChange;
  readonly isAllowed: boolean;
  readonly options: ReminderChangeOptions;
  readonly optionsRef: { readonly current: ReminderChangeOptions };
  readonly ask: ReturnType<typeof useAskedValues<ReminderSummaryView>>["ask"];
  readonly key: string;
  readonly seq: number;
  readonly finishCompleted: (() => void) | undefined;
}): Promise<void> {
  const { reminder, wanted, isAllowed, options, optionsRef, ask, key, seq, finishCompleted } = args;
  const isNewest = () => newestChangeSeqByKey.get(key) === seq;
  if (!isNewest()) return;
  const question = `Allow Airdust to change “${reminder.title}” in Apple Reminders?`;
  const retry = () => {
    if (isNewest()) void performReminderChange({ ...args, isAllowed: true });
  };
  if (!isAllowed) {
    offerAccess(options, { id: key, question, isAllowed, retry });
    return;
  }
  const outcome = await runReminderChange({
    reminder,
    wanted,
    options,
    optionsRef,
    ask,
    isNewest,
    finishCompleted,
  });
  if (outcome === "needs_access" && isNewest()) {
    offerAccess(options, { id: key, question, isAllowed, retry });
  }
}

/**
 * Changes reminders in Apple Reminders. A change shows at once and gives way to what Apple
 * Reminders holds when it has answered.
 */
export function useReminderChanges(options: ReminderChangeOptions) {
  const { reminders } = options;
  const { asked, ask } = useAskedValues<ReminderSummaryView>();
  const [removingIds] = useState(() => new Set<string>());
  const optionsRef = useLatestRef(options);
  const shownReminders = useMemo(
    () =>
      reminders.map((reminder) => {
        const changing = asked.get(reminder.id);
        return changing === undefined ? reminder : { ...reminder, ...changing.value };
      }),
    [reminders, asked],
  );

  const change = async (
    reminder: ReminderSummaryView,
    wanted: ReminderChange,
    isAllowed = options.tools.isChangeAllowed,
  ): Promise<void> => {
    const key = `${reminder.id}-${"completed" in wanted ? "done" : "time"}`;
    changeRequestSeq += 1;
    const seq = changeRequestSeq;
    recordNewestChangeSeq(key, seq);
    const finishCompleted =
      "completed" in wanted
        ? optionsRef.current.prepareCompleted?.(reminder.id, wanted.completed)
        : undefined;
    await performReminderChange({
      reminder,
      wanted,
      isAllowed,
      options,
      optionsRef,
      ask,
      key,
      seq,
      finishCompleted,
    });
  };

  const remove = async (
    reminder: ReminderSummaryView,
    isAllowed = options.tools.isChangeAllowed,
  ): Promise<void> => {
    const question = `Allow Airdust to delete “${reminder.title}” in Apple Reminders?`;
    const retry = () => void remove(reminder, true);
    if (removingIds.has(reminder.id)) return;
    removingIds.add(reminder.id);
    const outcome = isAllowed
      ? await removeReminder(reminder, withLiveCallbacks(options, optionsRef))
      : "needs_access";
    removingIds.delete(reminder.id);
    if (outcome === "needs_access") {
      offerAccess(options, { id: `${reminder.id}-delete`, question, isAllowed, retry });
    }
  };

  return { reminders: shownReminders, change, remove };
}
