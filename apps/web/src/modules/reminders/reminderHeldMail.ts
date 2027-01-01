import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { InboxItemView } from "@airdust/contracts";

import { tell } from "../../window/headerNotices.ts";
import type { WorkspaceActionContext } from "../../workspace/workspaceActions.ts";
import { isAttaching } from "../writing/drafts/draftActivity.ts";
import { restoreCancelledMail } from "../writing/drafts/restoreDraft.ts";
import type { LocalDraftEntry } from "../writing/drafts/savedDraftEntries.ts";
import { readStartedReply, removeSavedReply } from "../writing/drafts/savedDrafts.ts";
import { checkReminderDraft, readReminderDraftStatus } from "./reminderDraftKey.ts";

function moveReminderReplyToMail(reminderKey: string, targetId: string): boolean {
  if (isAttaching(readStartedReply(reminderKey).id ?? "")) return false;
  restoreCancelledMail(removeSavedReply(targetId, reminderKey));
  return true;
}

/** Moves an orphaned reminder reply back onto its original mail thread when that mail still exists. */
export async function relocateMailIfOrphaned(
  reminderId: string,
  reminderKey: string,
  inboxId: string,
): Promise<boolean> {
  if ((await checkReminderDraft(reminderId, reminderKey)) !== "orphaned") return false;
  const target = await callDaemonRpc<InboxItemView | null>("inbox.getItem", {
    id: inboxId,
  }).catch(() => null);
  if (target === null) return false;
  return moveReminderReplyToMail(reminderKey, target.id);
}

/** Opens an unsent reminder reply in its reminder, or relocates it to the original mail if orphaned. */
export async function openUnsentReminderReply(
  ctx: WorkspaceActionContext,
  mail: LocalDraftEntry,
): Promise<void> {
  if (mail.reminderId === undefined || mail.draftKey === undefined) return;
  const hasOpenedOther = ctx.watchOpenings();
  const status = await readReminderDraftStatus(mail.reminderId, mail.draftKey);
  if (hasOpenedOther()) return;
  if (status === "open" && ctx.openReminderDraft(mail.reminderId)) return;
  const target =
    mail.inboxId === undefined
      ? null
      : await callDaemonRpc<InboxItemView | null>("inbox.getItem", { id: mail.inboxId });
  if (hasOpenedOther()) return;
  if (target === null) {
    tell("The original mail is no longer available");
    return;
  }
  if (!moveReminderReplyToMail(mail.draftKey, target.id)) {
    tell("Wait for the file to finish attaching before moving this reply");
    return;
  }
  ctx.openMail(target.id);
}
