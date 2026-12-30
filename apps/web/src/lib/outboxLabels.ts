import { toast } from "@ui-sdk/react/toast";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { OutboxItemView, WrittenText } from "@airdust/contracts";

import { nameEventProblem } from "./event/panelText.ts";
import {
  describeHeldMail,
  LOOKING_FOR_ANSWERS,
  WAITING_FOR_MAIL,
  WAITING_FOR_NETWORK,
} from "./heldMailActions.ts";
import { showFailure, undoTime } from "./notices.ts";
import { endReplyUndo } from "./replyUndo.ts";

const SEND_ANYWAY_REASONS = new Set(["answered_meanwhile", "not_looked_at", LOOKING_FOR_ANSWERS]);

/** What an outbox item is called in a list. */
export function nameOutboxItem(item: Partial<Pick<OutboxItemView, "title" | "subject">>): string {
  return item.title || item.subject || "Draft";
}

/** Whether an outbox item needs the person's attention instead of sending on its own. */
export function isOutboxProblem(item: OutboxItemView): boolean {
  return item.state === "failed" || item.state === "held" || item.state === "uncertain";
}

function formatNeedingCount(needing: ReadonlyArray<OutboxItemView>): string {
  const allMail = needing.every((item) => item.source === "mail");
  if (allMail) {
    return needing.length === 1 ? "1 mail needs you" : `${String(needing.length)} mails need you`;
  }
  return needing.length === 1 ? "1 item needs you" : `${String(needing.length)} items need you`;
}

/** Subtitle under the Outbox heading, matching the design for empty, offline, and attention states. */
export function describeOutboxSubtitle(
  items: ReadonlyArray<OutboxItemView>,
  isOffline: boolean,
  draftCount = 0,
): string {
  if (items.length === 0) {
    if (draftCount === 0) return "Nothing waiting";
    return draftCount === 1 ? "1 unfinished draft" : `${String(draftCount)} unfinished drafts`;
  }
  const needing = items.filter(isOutboxProblem);
  if (isOffline) {
    const waitingCount = items.filter((item) => item.state === "waiting").length;
    if (waitingCount === 0 && needing.length > 0) return formatNeedingCount(needing);
    if (needing.length > 0)
      return `${formatNeedingCount(needing)} · The rest goes out when you’re online`;
    return "Goes out when you’re online";
  }
  if (needing.length === 0) return "Sending…";
  return formatNeedingCount(needing);
}

const REASON_LABELS: Readonly<Record<string, string>> = {
  timed_out: "Mail did not answer",
  mail_not_running: "Mail did not answer",
  waiting_for_network: "Queued to send",
  waiting_for_mail: "Waiting for Mail",
  answered_meanwhile: "Someone wrote again",
  not_looked_at: "Could not check for replies",
  [LOOKING_FOR_ANSWERS]: "Checking for replies",
};

const STATE_LABELS: Readonly<Record<string, string>> = {
  waiting: "Queued to send",
  sending: "Sending…",
  sent: "Sent",
  held: "Waits for you",
  uncertain: "May have been sent",
};

function describeSpecialReason(item: OutboxItemView, detailed: boolean): string | undefined {
  if (isUncertainChatDraft(item)) {
    return detailed
      ? "Airdust cannot tell whether this was sent. Check the conversation first."
      : "Check conversation first";
  }
  if (detailed && item.reason === "waiting_for_mail") return WAITING_FOR_MAIL;
  if (item.source === "mail" && item.state === "uncertain") {
    return detailed
      ? (describeHeldMail(item.state, item.reason) ?? "May have been sent")
      : "May have been sent";
  }
  const isExplained = item.state === "uncertain" && item.reason !== undefined;
  return detailed && isExplained ? `May have been sent. ${item.reason}` : undefined;
}

/** Short status or problem label for a row, or full warning/guidance for the detail footer. */
export function describeOutboxReason(
  item: OutboxItemView,
  isOffline: boolean,
  detailed = false,
): string {
  const status = describeStatus(item, isOffline, detailed);
  return detailed && item.sentBy !== undefined ? `Written by ${item.sentBy}. ${status}` : status;
}

/** The event is saved, but the person can have removed it since, so this only says what was done. */
function describeUnsentInvites(item: OutboxItemView, detailed: boolean): string {
  if (item.isEventChange === true) return "Changed in your calendar";
  if (item.people.length === 0) return "Added to your calendar";
  if (item.state === "uncertain") {
    return detailed
      ? "Added to your calendar. The invites may have been sent"
      : "Invites may have been sent";
  }
  if (!detailed) return "Invites not sent";
  const cause = item.reason === "mail" ? "" : `, because ${nameEventProblem(item.reason)}`;
  return `Added to your calendar, but the invites were not sent${cause}`;
}

function describeEventStatus(item: OutboxItemView, detailed: boolean): string {
  if (!isOutboxProblem(item)) {
    return REASON_LABELS[item.reason ?? ""] ?? STATE_LABELS[item.state] ?? "Queued to send";
  }
  if (item.isInCalendar === true) return describeUnsentInvites(item, detailed);
  const done = item.isEventChange === true ? "changed" : "added";
  if (item.state === "uncertain") {
    return `May have been ${done}${detailed ? ". Look in your calendar first" : ""}`;
  }
  return `Not ${done}${detailed ? `, because ${nameEventProblem(item.reason)}` : ""}`;
}

/** Says what something in the queue waits for, when that is more than its turn. */
function describeWaiting(
  item: OutboxItemView,
  isOffline: boolean,
  detailed: boolean,
): string | undefined {
  if (item.state !== "waiting") return undefined;
  if (detailed && item.isInCalendar === true && item.reason !== "waiting_for_mail") {
    return `Added to your calendar. The invites go out ${isOffline ? "when you’re online" : "soon"}`;
  }
  return isOffline ? "You’re offline" : undefined;
}

function describeStatus(item: OutboxItemView, isOffline: boolean, detailed: boolean): string {
  const special =
    describeWaiting(item, isOffline, detailed) ?? describeSpecialReason(item, detailed);
  if (special !== undefined) return special;
  if (item.kind === "event") return describeEventStatus(item, detailed);
  const label =
    (item.reason === undefined ? undefined : REASON_LABELS[item.reason]) ??
    STATE_LABELS[item.state];
  if (label !== undefined) return label;
  if (item.source === "mail") {
    return describeHeldMail(item.state, item.reason) ?? "Mail could not send this";
  }
  return item.reason ?? "Could not send";
}

function isUncertainChatDraft(item: OutboxItemView): boolean {
  return item.state === "uncertain" && item.kind === "agent-draft" && item.source !== "mail";
}

/** Whether the person has to look for it in the conversation, because it is not sent again. */
function canOnlyBeLookedFor(item: OutboxItemView): boolean {
  return item.canOnlyLook === true || isUncertainChatDraft(item);
}

/** Whether the calendar is looked at first, because it may have saved the event already. */
function isLookedForInCalendar(item: OutboxItemView): boolean {
  if (item.kind !== "event" || item.state !== "uncertain") return false;
  return item.isInCalendar !== true || item.people.length === 0;
}

/** What the button says when it only looks whether something went out. */
function findLookLabel(item: OutboxItemView): string | undefined {
  if (isLookedForInCalendar(item)) return "Check again";
  return canOnlyBeLookedFor(item) ? "Check chat" : undefined;
}

/** The event has ended, is gone, or was changed by the person meanwhile. */
const FINAL_EVENT_REASONS = new Set(["over", "gone", "changed_since"]);

/** Whether trying again cannot help. */
function isOver(item: OutboxItemView): boolean {
  return item.kind === "event" && FINAL_EVENT_REASONS.has(item.reason ?? "");
}

/** Whether an item requires sending to be enabled before manual send while online. */
export function needsAllowSend(item: OutboxItemView): boolean {
  if (isLookedForInCalendar(item)) return false;
  return (
    item.state === "held" ||
    item.state === "failed" ||
    item.state === "uncertain" ||
    item.reason === LOOKING_FOR_ANSWERS
  );
}

/** Whether the primary Outbox action button can actually act on this item now. */
export function canRunPrimaryOutboxAction(
  item: OutboxItemView,
  options: {
    readonly isOffline: boolean;
    readonly allowSend?: boolean | undefined;
    readonly canEnableSend?: boolean | undefined;
  },
): boolean {
  if (item.state === "sending" || item.state === "sent" || isOver(item)) return false;
  if (canOnlyBeLookedFor(item)) return options.isOffline;
  if (!options.isOffline && item.state === "waiting" && item.reason !== LOOKING_FOR_ANSWERS) {
    return false;
  }
  if (
    !options.isOffline &&
    options.allowSend === false &&
    needsAllowSend(item) &&
    options.canEnableSend === false
  ) {
    return false;
  }
  return true;
}

const TERMINAL_ACTION_LABELS: Readonly<Partial<Record<OutboxItemView["state"], string>>> = {
  sending: "Sending",
  sent: "Sent",
};

const RETRY_ACTION_LABELS: Readonly<Partial<Record<OutboxItemView["state"], string>>> = {
  failed: "Try again",
  uncertain: "Send again",
};

/** Label for the primary black button in the Outbox detail footer. */
export function primaryOutboxActionLabel(
  item: OutboxItemView,
  options: {
    readonly isOffline: boolean;
    readonly allowSend: boolean;
    readonly canEnableSend?: boolean | undefined;
  },
): string {
  const terminal = TERMINAL_ACTION_LABELS[item.state];
  if (terminal !== undefined) return terminal;
  if (options.isOffline) return "Try now";
  const lookLabel = findLookLabel(item);
  if (lookLabel !== undefined) return lookLabel;
  if (item.state === "waiting" && item.reason !== LOOKING_FOR_ANSWERS) return "Waiting";
  if (!options.allowSend && needsAllowSend(item) && options.canEnableSend !== false) {
    return "Turn on sending";
  }
  const retry = RETRY_ACTION_LABELS[item.state];
  if (retry !== undefined) return retry;
  return SEND_ANYWAY_REASONS.has(item.reason ?? "") ? "Send anyway" : "Send";
}

/** Saves an in-place text edit for a queued or held outbox item, preserving formatting. */
export async function saveOutboxEdit(
  outboxId: string,
  body: string,
  written?: WrittenText,
): Promise<boolean> {
  try {
    const change = body === "" ? { body, written: written ?? [] } : { body, written };
    await callDaemonRpc("outbox.change", { outboxId, ...change });
    return true;
  } catch (err) {
    showFailure(err, "Could not update this message");
    return false;
  }
}

/** Sends or retries an item from the Outbox page, showing a Cancel toast during undo grace. */
export async function sendFromOutbox(
  { id: outboxId, kind, people }: Pick<OutboxItemView, "id" | "kind" | "people">,
  onCancel?: () => void,
): Promise<boolean> {
  try {
    const res = await callDaemonRpc<{
      readonly state: string;
      readonly sendsAt?: number;
    }>("outbox.send", { outboxId });
    endReplyUndo(outboxId);
    if (res.state === "confirmed") {
      const isOnlyAdded = kind === "event" && people.length === 0;
      toast(isOnlyAdded ? "This is in your calendar" : "This was already sent");
    } else if (res.state === "pending_undo" && onCancel !== undefined) {
      const text = res.sendsAt === undefined ? WAITING_FOR_NETWORK : "Queued to send";
      toast(text, {
        ...undoTime(res.sendsAt),
        action: { label: "Cancel", onAction: onCancel },
      });
    }
    return true;
  } catch (err) {
    showFailure(err, "Could not send this message");
    return false;
  }
}
