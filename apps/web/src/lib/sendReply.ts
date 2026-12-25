import { type ReplyMode, restoreReplyText, sendDraft, type useSavedReply } from "./savedDrafts.ts";
import type { AttachedFileItem } from "./workspaceTypes.ts";

export interface ComposerRecipients {
  readonly to: string;
  readonly cc: string;
  readonly replyMode: ReplyMode;
}

export type SendReply = (
  text: string,
  recipients?: ComposerRecipients,
  attachments?: ReadonlyArray<AttachedFileItem>,
  sendId?: string,
) => Promise<boolean> | void;

/** Empties the box at once, so that what is typed next is a message of its own. */
export async function sendChatText(
  draftKey: string,
  saved: ReturnType<typeof useSavedReply>,
  onSend: SendReply,
): Promise<void> {
  const { id, text, attachments } = saved;
  saved.clearSent({ text, attachments });
  const ok = await onSend(text.trim(), undefined, attachments, id);
  if (ok === false) restoreReplyText(draftKey, text, id);
}

/** Keeps the reply in its box until it was handed over. */
export async function sendMailReply(
  draftKey: string,
  saved: ReturnType<typeof useSavedReply>,
  mail: {
    readonly recipients: ComposerRecipients | undefined;
    readonly onSend: SendReply;
    readonly onSent: () => void;
  },
): Promise<void> {
  const { id, text, attachments } = saved;
  await sendDraft(draftKey, async () => {
    const ok = await mail.onSend(text.trim(), mail.recipients, attachments, id);
    if (ok === false) return;
    saved.clearSent({ text, attachments });
    mail.onSent();
  });
}
