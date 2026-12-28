import { toast } from "@ui-sdk/react/toast";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { UnsentMailView } from "@airdust/contracts";

import {
  forgetMailDraftKey,
  isReminderCompleted,
  parseReminderDraftKey,
  resolveEditReminderTarget,
  resolveMailDraftKey,
} from "./reminderDraftKey.ts";
import { openUnsentReminderReply, relocateMailIfOrphaned } from "./reminderHeldMail.ts";
import { endReplyUndo, keepReplyUndo } from "./replyUndo.ts";
import { restoreCancelledMail } from "./restoreDraft.ts";
import type { LocalDraftEntry } from "./savedDraftEntries.ts";
import type { CancelledMail, SavedEmail } from "./savedDrafts.ts";
import { undoTime } from "./undoTime.ts";
import { toastRpcError } from "./workspaceActionHelpers.ts";
import type { WorkspaceActionContext } from "./workspaceActions.ts";

/** Result returned by `outbox.cancel` for a queued mail or approved draft. */
export interface CancelledSend {
  readonly cancelled?: boolean;
  readonly isHeld?: boolean;
  readonly mail?: CancelledMail;
  readonly reopenedDraftInboxId?: string;
}

/** What is said of a reply that was stopped and came from a draft. */
export const WAITS_AS_DRAFT = "Not sent. It waits in your inbox as a draft";

/** Says how a cancel went, unless that shows by itself. */
export function describeCancel(res: CancelledSend, isInView: boolean): string | undefined {
  if (res.isHeld === true) return "Not sent again. It may have been sent before";
  if (res.cancelled !== true) return "Message is already sending or sent";
  return isInView ? undefined : "Cancelled queued send";
}

/** A mail in the outbox, as it is acted on. */
export interface QueuedMail {
  readonly outboxId: string;
  readonly inboxId?: string | undefined;
  /** Whether what happens to it shows where it was acted on, so that no message has to say it. */
  readonly isInView: boolean;
}

/** The states of a mail that only goes out when asked to. */
export type HeldState = Exclude<UnsentMailView["state"], "waiting">;

/** What the button that sends a held mail says. */
export const SEND_LABELS: Record<HeldState, string> = {
  staged_no_send: "Send",
  failed: "Try again",
  uncertain: "Send again",
};

const SEND_FAILURES: Record<string, string> = {
  mail_not_running: "Mail could not be opened.",
  timed_out: "Mail did not answer in time.",
  automation_denied:
    "Airdust is not allowed to control Mail. Allow it in System Settings under Privacy & Security, Automation.",
  sender_rejected_by_mail: "Mail cannot send from this address.",
  rejected_by_mail: "Mail refused this message.",
  sent_not_readable: "Airdust could not look in Sent.",
  "error:sending_off": "Sending was turned off before this went out.",
  "error:account_disabled": "This account is turned off in Airdust.",
  "error:channel_disabled": "This channel is turned off in Airdust.",
  "error:agent_revoked": "The connection that wrote this was revoked.",
  "error:agent_account_not_scoped":
    "The connection that wrote this may no longer use this account.",
  "error:agent_mac_invalid":
    "The connection that wrote this was changed outside Airdust, so it is no longer trusted.",
  "error:send_policy_unknown_recipient":
    "A connection can only write to people you had mail with before.",
  "error:attachments_unsupported": "Its attachments were not saved. Edit it and attach them again.",
};

export const MAY_HAVE_BEEN_SENT =
  "This may have been sent already. Look in Sent before sending it again.";

export const WAITING_FOR_MAIL =
  "Waiting for Apple Mail. If macOS asks whether Airdust may control Mail, choose Allow.";

export const WAITING_FOR_NETWORK = "Goes out when you’re online";

/** Why a queued reply waits although there is a connection. It can be sent without that. */
export const LOOKING_FOR_ANSWERS = "looking_for_answers";

const UNTRIED_STATES = new Set(["waiting", "pending_undo", "staged_no_send"]);

const WAITING: Record<string, string> = {
  waiting_for_mail: WAITING_FOR_MAIL,
  waiting_for_network: WAITING_FOR_NETWORK,
  answered_meanwhile: "A new message came in before this went out.",
  not_looked_at: "Airdust could not check for new messages before this went out.",
  [LOOKING_FOR_ANSWERS]: "Checking for new messages before this goes out.",
};

/** Says in plain words why a mail did not go out, or what to check first. */
export function describeHeldMail(state: string | undefined, reason?: string): string | undefined {
  if (UNTRIED_STATES.has(state ?? "")) return WAITING[reason ?? ""];
  const known = SEND_FAILURES[reason ?? ""];
  if (state === "uncertain") {
    return known === undefined ? MAY_HAVE_BEEN_SENT : `${known} ${MAY_HAVE_BEEN_SENT}`;
  }
  if (state !== "failed") return undefined;
  if (known !== undefined) return known;
  const isSentence = reason !== undefined && reason.includes(" ");
  return isSentence ? `${reason}.` : "Mail could not prepare this message.";
}

const editing = new Set<string>();

/** Runs one edit of a mail at a time, so that a double click takes it out once. */
async function editOnce(id: string, edit: () => Promise<boolean>): Promise<boolean> {
  if (editing.has(id)) return false;
  editing.add(id);
  try {
    return await edit();
  } finally {
    editing.delete(id);
  }
}

function restoreMail(mail: CancelledMail, draftKey?: string): SavedEmail | undefined {
  const missingFiles = mail.kind === "new" ? (mail.missingFiles ?? []) : [];
  if (missingFiles.length > 0) toast(`Not saved, attach again: ${missingFiles.join(", ")}`);
  return restoreCancelledMail(mail, draftKey);
}

type TakenOutMail =
  | { readonly kind: "email"; readonly email: SavedEmail }
  | { readonly kind: "reminder"; readonly reminderId: string }
  | { readonly kind: "draft"; readonly inboxId: string }
  | { readonly kind: "mail" };

/**
 * Puts a mail that left the outbox back where it was written, also when that was a drafted mail.
 * Reports whether it belongs in Compose, a completed reminder, or the mail thread.
 */
export async function putBackMail(
  mail: CancelledMail | undefined,
  inboxId: string | undefined,
  outboxId: string,
  draftKey?: string,
): Promise<TakenOutMail> {
  if (mail === undefined) {
    forgetMailDraftKey(outboxId);
    await callDaemonRpc("inbox.undo", { id: inboxId, outboxId });
    return { kind: "mail" };
  }
  const storedKey = draftKey ?? resolveMailDraftKey(outboxId);
  forgetMailDraftKey(outboxId);
  const parsed = storedKey === undefined ? undefined : parseReminderDraftKey(storedKey);
  if (storedKey === undefined || parsed === undefined || mail.kind !== "reply") {
    const email = restoreMail(mail, storedKey);
    return email === undefined ? { kind: "mail" } : { kind: "email", email };
  }
  if (!isReminderCompleted(parsed.reminderId)) {
    restoreMail(mail);
    return { kind: "mail" };
  }
  restoreMail(mail, storedKey);
  const relocated = await relocateMailIfOrphaned(parsed.reminderId, storedKey, mail.inboxId);
  return relocated ? { kind: "mail" } : { kind: "reminder", reminderId: parsed.reminderId };
}

/**
 * Saves a held mail as a draft before it leaves the outbox, so that it is always in one of them.
 * The daemon does both at once for a drafted mail, which it returns nothing for.
 */
async function takeOutToEdit(
  outboxId: string,
  options?: { readonly useRememberedBox?: boolean },
): Promise<TakenOutMail | undefined> {
  const { mail, mayHaveBeenSent, reopenedDraftInboxId } = await callDaemonRpc<{
    readonly mail?: CancelledMail;
    readonly mayHaveBeenSent: boolean;
    readonly reopenedDraftInboxId?: string;
  }>("outbox.edit", { outboxId });
  if (mail === undefined) {
    if (mayHaveBeenSent) toast(MAY_HAVE_BEEN_SENT);
    return reopenedDraftInboxId === undefined
      ? undefined
      : { kind: "draft", inboxId: reopenedDraftInboxId };
  }
  const reminderTarget =
    options?.useRememberedBox === true
      ? await resolveEditReminderTarget(outboxId, mail.kind === "reply")
      : undefined;
  const email = restoreMail(mail, reminderTarget?.draftKey);
  await callDaemonRpc("outbox.discard", { outboxId });
  forgetMailDraftKey(outboxId);
  if (reminderTarget !== undefined) {
    return { kind: "reminder", reminderId: reminderTarget.reminderId };
  }
  return email === undefined ? { kind: "mail" } : { kind: "email", email };
}

/**
 * Opens Compose, a reopened draft, or a completed reminder when restored there; returns true if
 * already opened.
 */
export function openRestoredMail(
  ctx: WorkspaceActionContext,
  placed: TakenOutMail | undefined,
  allowReminderOpen: boolean,
  hasMovedOn?: () => boolean,
): boolean {
  if (placed?.kind === "email") {
    if (hasMovedOn?.()) {
      toast("Draft kept in Unsent");
      return true;
    }
    ctx.openCompose(placed.email, { keepActiveEvent: true });
    return true;
  }
  if (placed?.kind === "draft") {
    if (!hasMovedOn?.()) ctx.openMail(placed.inboxId);
    return true;
  }
  return (
    allowReminderOpen &&
    placed?.kind === "reminder" &&
    !hasMovedOn?.() &&
    ctx.openReminderDraft(placed.reminderId)
  );
}

async function openReminderReplyWithToast(
  ctx: WorkspaceActionContext,
  draft: LocalDraftEntry,
): Promise<void> {
  try {
    await openUnsentReminderReply(ctx, draft);
  } catch (err) {
    toastRpcError(err, "Could not open this message");
  }
}

/** Actions on mail that was held back, failed or may not have arrived. */
export function createHeldMailActions(
  ctx: WorkspaceActionContext,
  reloadMail: (inboxId: string) => Promise<void>,
  cancelQueued: (mail: QueuedMail) => Promise<unknown>,
) {
  const refresh = async (inboxId: string | undefined) => {
    await ctx.refreshSnapshot();
    if (inboxId !== undefined) await reloadMail(inboxId);
  };
  return {
    sendHeldMail: async (mail: QueuedMail): Promise<void> => {
      const { outboxId, inboxId } = mail;
      try {
        const res = await callDaemonRpc<{
          readonly state: string;
          readonly sendsAt?: number;
        }>("outbox.send", { outboxId });
        const text = res.sendsAt === undefined ? WAITING_FOR_NETWORK : "Queued to send";
        const undo = () => void cancelQueued({ ...mail, isInView: false });
        if (res.state === "confirmed") toast("This was already sent");
        else if (mail.isInView) keepReplyUndo(outboxId, { text, sendsAt: res.sendsAt, undo });
        else {
          toast(text, { ...undoTime(res.sendsAt), action: { label: "Cancel", onAction: undo } });
        }
      } catch (err) {
        toastRpcError(err, "Could not send this message");
      }
      await refresh(inboxId);
    },
    sendMailNow: async (outboxId: string, inboxId: string): Promise<void> => {
      try {
        await callDaemonRpc("outbox.sendNow", { outboxId });
        endReplyUndo(outboxId);
      } catch (err) {
        toastRpcError(err, "Could not send this message now");
      }
      await refresh(inboxId);
    },
    openReminderReplyDraft: (draft: LocalDraftEntry): Promise<void> =>
      openReminderReplyWithToast(ctx, draft),
    editHeldMail: (outboxId: string, inboxId?: string): Promise<boolean> =>
      editOnce(outboxId, async () => {
        const hasMovedOn = ctx.watchOpenings();
        let openInInbox = false;
        try {
          const taken = await takeOutToEdit(outboxId, { useRememberedBox: true });
          openInInbox = !openRestoredMail(ctx, taken, true, hasMovedOn) && !hasMovedOn();
        } catch (err) {
          toastRpcError(err, "Could not open this message");
        }
        await refresh(inboxId);
        return openInInbox;
      }),
  };
}
