import { parseSaved, readRaw, writeRaw } from "./draftStorage.ts";
import {
  EMPTY_REPLY,
  readStartedReply,
  type ReplyMode,
  restoreCancelledMail,
  restoreReplyText,
  saveReply,
  sendDraft,
  type useSavedReply,
} from "./savedDrafts.ts";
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

interface WaitingText {
  readonly id: string | undefined;
  readonly text: string;
}

const handingOver = new Set<string>();

/** Reads the texts sent from a chat box that were not accepted yet, oldest first. */
function readWaiting(draftKey: string): ReadonlyArray<WaitingText> {
  return parseSaved<ReadonlyArray<WaitingText>>(readRaw(`waiting:${draftKey}`), []);
}

function saveWaiting(draftKey: string, texts: ReadonlyArray<WaitingText>): void {
  writeRaw(`waiting:${draftKey}`, texts.length === 0 ? "" : JSON.stringify(texts));
}

/** Puts texts that were sent but never accepted back in their box, also after a restart. */
export function restoreWaitingTexts(draftKey: string): void {
  const waiting = readWaiting(draftKey);
  if (waiting.length === 0 || handingOver.has(draftKey)) return;
  saveWaiting(draftKey, []);
  restoreReplyText(draftKey, waiting.map(({ text }) => text).join("\n\n"), waiting[0]?.id);
}

async function handOverWaiting(draftKey: string, onSend: SendReply): Promise<void> {
  let next = readWaiting(draftKey)[0];
  while (next !== undefined) {
    const ok = await onSend(next.text.trim(), undefined, undefined, next.id);
    if (ok === false) return;
    saveWaiting(draftKey, readWaiting(draftKey).slice(1));
    next = readWaiting(draftKey)[0];
  }
}

/** Empties the box at once, and hands over its text once the ones before it were accepted. */
export async function sendChatText(
  draftKey: string,
  saved: ReturnType<typeof useSavedReply>,
  onSend: SendReply,
): Promise<void> {
  const { id, text, attachments } = saved;
  saveWaiting(draftKey, [...readWaiting(draftKey), { id, text }]);
  saved.clearSent({ text, attachments });
  if (handingOver.has(draftKey)) return;
  handingOver.add(draftKey);
  try {
    await handOverWaiting(draftKey, onSend);
  } finally {
    handingOver.delete(draftKey);
    restoreWaitingTexts(draftKey);
  }
}

/**
 * Empties the box at once. Until the reply was accepted it is set aside behind what is typed next,
 * and when it was refused it comes back in front of that.
 */
export async function sendMailReply(
  draftKey: string,
  mail: {
    readonly recipients: ComposerRecipients | undefined;
    readonly onSend: SendReply;
    readonly onSent: () => void;
  },
): Promise<void> {
  const sent = readStartedReply(draftKey);
  const { setAside, ...reply } = sent;
  const { replyMode, answeredItemId, recipients } = sent;
  saveReply(draftKey, {
    ...EMPTY_REPLY,
    replyMode,
    answeredItemId,
    recipients,
    setAside: sent,
  });
  const ok = await sendDraft(draftKey, async () =>
    mail.onSend(sent.text.trim(), mail.recipients, sent.attachments, sent.id),
  );
  const typed = readStartedReply(draftKey);
  const hasTypedOn = typed.id !== sent.id;
  if (hasTypedOn) saveReply(draftKey, { ...typed, setAside });
  else saveReply(draftKey, ok === false ? sent : (setAside ?? EMPTY_REPLY));
  if (ok !== false) mail.onSent();
  else if (hasTypedOn) {
    restoreCancelledMail({ kind: "reply", inboxId: draftKey.slice("mail:".length), ...reply });
  }
}
