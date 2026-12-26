import { sendDraft } from "./draftActivity.ts";
import { parseSaved, readRaw, writeRaw } from "./draftStorage.ts";
import { type DraftText, joinDraftTexts } from "./draftText.ts";
import {
  EMPTY_REPLY,
  isStarted,
  newDraftId,
  readReply,
  readStartedReply,
  type ReplyMode,
  restoreCancelledMail,
  restoreChatText,
  type SavedReply,
  saveReply,
  type useSavedReply,
} from "./savedDrafts.ts";
import type { AttachedFileItem } from "./workspaceTypes.ts";

export interface ComposerRecipients {
  readonly to: string;
  readonly cc: string;
  readonly replyMode: ReplyMode;
}

export type SendReply = (
  text: DraftText,
  recipients?: ComposerRecipients,
  attachments?: ReadonlyArray<AttachedFileItem>,
  sendId?: string,
) => Promise<boolean> | void;

interface WaitingText extends DraftText {
  readonly id: string | undefined;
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
  restoreChatText(draftKey, joinDraftTexts(waiting, "plain"), waiting[0]?.id);
}

async function handOverWaiting(draftKey: string, onSend: SendReply): Promise<void> {
  let next = readWaiting(draftKey)[0];
  while (next !== undefined) {
    const ok = await onSend(next, undefined, undefined, next.id);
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
  const { id, text, written } = saved;
  saveWaiting(draftKey, [...readWaiting(draftKey), { id, text, written }]);
  saved.clearSent(saved);
  if (handingOver.has(draftKey)) return;
  handingOver.add(draftKey);
  try {
    await handOverWaiting(draftKey, onSend);
  } finally {
    handingOver.delete(draftKey);
    restoreWaitingTexts(draftKey);
  }
}

/** Takes out one reply, and keeps what is in front of it and behind it. */
function withoutReply(reply: SavedReply | undefined, id: string): SavedReply | undefined {
  if (reply === undefined || reply.id === id) return reply?.setAside;
  return { ...reply, setAside: withoutReply(reply.setAside, id) };
}

/** Reads what is left once a reply was handed over, also what was set aside meanwhile. */
function readReplyWithout(draftKey: string, id: string): SavedReply {
  const reply = withoutReply(readReply(draftKey), id) ?? EMPTY_REPLY;
  return isStarted(reply) ? reply : (reply.setAside ?? EMPTY_REPLY);
}

/**
 * Empties the box at once. Until the reply was accepted it is set aside behind what is typed next,
 * and when it was refused it comes back in front of that. It keeps its id: it may have been
 * accepted without the answer arriving, and is then not sent twice.
 */
export async function sendMailReply(
  draftKey: string,
  mail: {
    readonly recipients: ComposerRecipients | undefined;
    readonly onSend: SendReply;
    /** Called with the text that is in the box now, unless something was typed since. */
    readonly onSent: (textInBox: string) => void;
  },
): Promise<void> {
  const { id = newDraftId("reply"), setAside, ...reply } = readStartedReply(draftKey);
  const { replyMode, attachments, answeredItemId, recipients } = reply;
  const sent = { ...reply, id, setAside };
  saveReply(draftKey, { ...EMPTY_REPLY, replyMode, answeredItemId, recipients, setAside: sent });
  const ok = await sendDraft(draftKey, async () =>
    mail.onSend(reply, mail.recipients, attachments, id),
  );
  const hasTypedOn = readStartedReply(draftKey).id !== id;
  const rest = readReplyWithout(draftKey, id);
  if (ok !== false) {
    saveReply(draftKey, rest);
    if (!hasTypedOn) mail.onSent(rest.text);
  } else if (hasTypedOn) {
    saveReply(draftKey, rest);
    restoreCancelledMail({ kind: "reply", inboxId: draftKey.slice("mail:".length), ...reply, id });
    saveReply(draftKey, { ...readReply(draftKey), id });
  } else {
    saveReply(draftKey, { ...sent, setAside: isStarted(rest) ? rest : undefined });
  }
}
