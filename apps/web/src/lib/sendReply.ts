import { sendDraft } from "./draftActivity.ts";
import { parseSaved, readRaw, writeRaw } from "./draftStorage.ts";
import { type DraftText, joinDraftTexts } from "./draftText.ts";
import {
  MAX_MERGED_BYTES,
  restoreCancelledMail,
  restoreChatText,
  totalFileBytes,
} from "./restoreDraft.ts";
import {
  EMPTY_REPLY,
  isTied,
  newDraftId,
  readReply,
  readStartedReply,
  type ReplyMode,
  type SavedReply,
  saveReply,
  type useSavedReply,
} from "./savedDrafts.ts";
import type { AttachedFileItem } from "./workspaceTypes.ts";

export interface ComposerRecipients {
  readonly to: string;
  readonly cc: string;
  readonly bcc?: string | undefined;
  /** Left out for the subject of the message it answers. */
  readonly subject?: string | undefined;
  readonly replyMode: ReplyMode;
}

export interface SendReplyOptions {
  readonly recipients?: ComposerRecipients | undefined;
  readonly attachments?: ReadonlyArray<AttachedFileItem> | undefined;
  readonly sendId?: string | undefined;
  readonly keepSeparate?: boolean | undefined;
}

export type SendReply = (text: DraftText, options?: SendReplyOptions) => Promise<boolean> | void;

interface WaitingText extends DraftText {
  readonly id: string | undefined;
  readonly attachments?: ReadonlyArray<AttachedFileItem> | undefined;
  readonly keepSeparate?: boolean | undefined;
  readonly isSuggested?: boolean | undefined;
}

const handingOver = new Map<string, Promise<boolean>>();

/** Reads the texts sent from a chat box that were not accepted yet, oldest first. */
function readWaiting(draftKey: string): ReadonlyArray<WaitingText> {
  return parseSaved<ReadonlyArray<WaitingText>>(readRaw(`waiting:${draftKey}`), []);
}

/** Whether a chat box still has texts waiting to be handed over, such as after a reload. */
export function hasWaitingTexts(draftKey: string): boolean {
  return readWaiting(draftKey).length > 0;
}

/** Whether the only waiting text in a chat box is an untouched ready-reply suggestion. */
export function hasOnlySuggestedWaiting(draftKey: string): boolean {
  const waiting = readWaiting(draftKey);
  return waiting.length === 1 && waiting[0]?.isSuggested === true;
}

/** Whether a chat box is currently handing a message over to the daemon. */
export function isChatHandingOver(draftKey: string): boolean {
  return handingOver.has(draftKey);
}

function saveWaiting(draftKey: string, texts: ReadonlyArray<WaitingText>): void {
  writeRaw(`waiting:${draftKey}`, texts.length === 0 ? "" : JSON.stringify(texts));
}

function toSetAsideChain(entries: ReadonlyArray<WaitingText>): SavedReply | undefined {
  let tail: SavedReply | undefined;
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const entry = entries[i];
    if (entry === undefined) continue;
    tail = {
      ...EMPTY_REPLY,
      id: entry.id,
      text: entry.text,
      written: entry.written,
      attachments: entry.attachments ?? [],
      keepSeparate: entry.keepSeparate,
      setAside: tail,
    };
  }
  return tail;
}

function splitWaitingForRestore(
  waiting: ReadonlyArray<WaitingText>,
  currentBytes: number,
): { readonly merged: ReadonlyArray<WaitingText>; readonly overflow: ReadonlyArray<WaitingText> } {
  const merged: Array<WaitingText> = [];
  let bytes = currentBytes;
  const firstFixed =
    (waiting[0]?.attachments?.length ?? 0) > 0 || waiting[0]?.keepSeparate === true;
  for (const entry of waiting) {
    const entryFiles = entry.attachments ?? [];
    const entryBytes = totalFileBytes(entryFiles);
    const keepSeparate = firstFixed || entryFiles.length > 0 || entry.keepSeparate === true;
    if (merged.length > 0 && (keepSeparate || bytes + entryBytes > MAX_MERGED_BYTES)) break;
    merged.push(entry);
    bytes += entryBytes;
  }
  return { merged, overflow: waiting.slice(merged.length) };
}

/** Puts texts that were sent but never accepted back in their box, also after a restart. */
export function restoreWaitingTexts(
  draftKey: string,
  options?: { readonly keepSuggested?: boolean },
): void {
  const waiting = readWaiting(draftKey);
  if (waiting.length === 0 || handingOver.has(draftKey)) return;
  saveWaiting(draftKey, []);
  const { merged, overflow } = splitWaitingForRestore(
    waiting,
    totalFileBytes(readReply(draftKey).attachments),
  );
  const first = merged[0];
  const canKeepSuggested =
    options?.keepSuggested === true && merged.length === 1 && overflow.length === 0;
  restoreChatText(draftKey, {
    ...joinDraftTexts(merged, "plain"),
    id: first?.id,
    attachments: merged.flatMap(({ attachments = [] }) => attachments),
    keepSeparate: first?.keepSeparate,
    isSuggested: canKeepSuggested ? first?.isSuggested : undefined,
    setAside: toSetAsideChain(overflow),
  });
}

async function handOverWaiting(draftKey: string, onSend: SendReply): Promise<boolean> {
  let next = readWaiting(draftKey)[0];
  while (next !== undefined) {
    const ok = await onSend(next, {
      attachments: next.attachments,
      sendId: next.id,
      keepSeparate: next.keepSeparate,
    });
    if (ok === false) return false;
    saveWaiting(draftKey, readWaiting(draftKey).slice(1));
    next = readWaiting(draftKey)[0];
  }
  return true;
}

/** Empties the box at once, and hands over its text once the ones before it were accepted. */
export async function sendChatText(
  draftKey: string,
  saved: ReturnType<typeof useSavedReply>,
  onSend: SendReply,
): Promise<boolean> {
  const { id, text, written, attachments, keepSeparate, isSuggested } = saved;
  saveWaiting(draftKey, [
    ...readWaiting(draftKey),
    { id, text, written, attachments, keepSeparate, isSuggested },
  ]);
  saved.clearSent(saved);
  const active = handingOver.get(draftKey);
  if (active !== undefined) return active;
  const run = (async () => {
    try {
      return await handOverWaiting(draftKey, onSend);
    } finally {
      handingOver.delete(draftKey);
      restoreWaitingTexts(draftKey, { keepSuggested: true });
    }
  })();
  handingOver.set(draftKey, run);
  return run;
}

/** Takes out one reply, and keeps what is in front of it and behind it. */
function withoutReply(reply: SavedReply | undefined, id: string): SavedReply | undefined {
  if (reply === undefined || reply.id === id) return reply?.setAside;
  return { ...reply, setAside: withoutReply(reply.setAside, id) };
}

/**
 * Reads what is left once a reply was handed over, also what was set aside meanwhile. People that
 * were chosen since stay chosen for the next one, and those of the sent reply do not.
 */
function readReplyWithout(draftKey: string, sentId: string) {
  const reply = withoutReply(readReply(draftKey), sentId) ?? EMPTY_REPLY;
  return isTied(reply) ? reply : (reply.setAside ?? EMPTY_REPLY);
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
): Promise<boolean> {
  const { id = newDraftId("reply"), setAside, ...reply } = readStartedReply(draftKey);
  const { attachments } = reply;
  const sent = { ...reply, id, setAside };
  saveReply(draftKey, { ...EMPTY_REPLY, setAside: sent });
  const { wasAccepted, hasTypedOn, rest } = await sendDraft(draftKey, async () => {
    const ok = await mail.onSend(reply, {
      recipients: mail.recipients,
      attachments,
      sendId: id,
    });
    const left = {
      wasAccepted: ok !== false,
      hasTypedOn: readStartedReply(draftKey).id !== id,
      rest: readReplyWithout(draftKey, id),
    };
    if (left.wasAccepted) saveReply(draftKey, left.rest);
    return left;
  });
  if (wasAccepted) {
    if (!hasTypedOn) mail.onSent(rest.text);
  } else if (hasTypedOn) {
    saveReply(draftKey, rest);
    restoreCancelledMail({ kind: "reply", inboxId: "", ...reply, id }, draftKey);
    saveReply(draftKey, { ...readReply(draftKey), id });
  } else {
    saveReply(draftKey, { ...sent, setAside: isTied(rest) ? rest : undefined });
  }
  return wasAccepted;
}
