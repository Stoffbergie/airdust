// @effect-diagnostics globalDate:off
import { sendDraft } from "./draftActivity.ts";
import { notify, parseSaved, readRaw, writeRaw } from "./draftStorage.ts";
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
  /** Called with why it was not sent, by a chat that says so on the message itself. */
  readonly onFailed?: ((reason: string) => void) | undefined;
  /** Called with its place in the outbox, when it can be taken back from there. */
  readonly onStaged?: ((outboxId: string) => void) | undefined;
}

export type SendReply = (text: DraftText, options?: SendReplyOptions) => Promise<boolean> | void;

export interface WaitingText extends DraftText {
  readonly id: string | undefined;
  readonly sentAtMs?: number | undefined;
  readonly attachments?: ReadonlyArray<AttachedFileItem> | undefined;
  readonly keepSeparate?: boolean | undefined;
  readonly isSuggested?: boolean | undefined;
  /** True once it, or one before it, was not taken. It then only goes out when asked to. */
  readonly isHeld?: boolean | undefined;
  /** Why it was not taken. Absent while it only waits behind one that was not. */
  readonly reason?: string | undefined;
}

/** A text the daemon has, until the conversation was loaded with it. */
export interface AcceptedText extends WaitingText {
  readonly acceptedAtMs: number;
  /** Its place in the outbox, while it can be taken back from there. */
  readonly outboxId?: string | undefined;
}

const NONE_ACCEPTED: ReadonlyArray<AcceptedText> = [];

const handingOver = new Map<string, Promise<boolean>>();
const accepted = new Map<string, ReadonlyArray<AcceptedText>>();
/** How to send the texts of a chat box that were not taken after all. */
const resends = new Map<string, SendReply>();

/** Reads the texts sent from a chat box that were not accepted yet, oldest first. */
function readWaiting(draftKey: string): ReadonlyArray<WaitingText> {
  return parseSaved<ReadonlyArray<WaitingText>>(readRaw(`waiting:${draftKey}`), []);
}

/** The texts of a chat box that stand in the conversation without being accepted, as stored. */
export function readUnaccepted(draftKey: string): string {
  const isShown = handingOver.has(draftKey) || resends.has(draftKey);
  return isShown ? readRaw(`waiting:${draftKey}`) : "";
}

export function readAccepted(draftKey: string): ReadonlyArray<AcceptedText> {
  return accepted.get(draftKey) ?? NONE_ACCEPTED;
}

/** Whether texts of a chat box stand in the conversation without having been loaded with it. */
export function hasTextsInPlace(draftKey: string): boolean {
  return readUnaccepted(draftKey) !== "" || readAccepted(draftKey).length > 0;
}

/** Lets go of the accepted texts that are in a conversation asked for at this time. */
export function forgetAccepted(draftKey: string, askedAtMs: number): void {
  const texts = readAccepted(draftKey);
  const rest = texts.filter((text) => text.acceptedAtMs > askedAtMs);
  if (rest.length === texts.length) return;
  accepted.set(draftKey, rest);
  notify();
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
  if (waiting.length === 0 || handingOver.has(draftKey) || resends.has(draftKey)) return;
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

/** A text that was edited and sent again has the same id, but was sent at another time. */
const isSameText = (a: WaitingText, b: WaitingText) => a.id === b.id && a.sentAtMs === b.sentAtMs;

function isWaiting(draftKey: string, text: WaitingText): boolean {
  return readWaiting(draftKey).some((other) => isSameText(other, text));
}

function removeWaiting(draftKey: string, text: WaitingText): void {
  const rest = readWaiting(draftKey).filter((other) => !isSameText(other, text));
  if (rest.length === 0) resends.delete(draftKey);
  saveWaiting(draftKey, rest);
}

/** Keeps showing a text the daemon has, until the conversation was loaded with it. */
export function acceptText(draftKey: string, text: WaitingText, outboxId?: string): void {
  if (!isWaiting(draftKey, text)) return;
  const acceptedText = { ...text, outboxId, acceptedAtMs: performance.now() };
  accepted.set(draftKey, [...readAccepted(draftKey), acceptedText]);
  removeWaiting(draftKey, text);
}

function readNextToSend(draftKey: string): WaitingText | undefined {
  return readWaiting(draftKey).find((text) => text.isHeld !== true);
}

async function handOverWaiting(draftKey: string, onSend: SendReply): Promise<boolean> {
  let next = readNextToSend(draftKey);
  while (next !== undefined) {
    const { id, attachments, keepSeparate } = next;
    const answer: { reason?: string; outboxId?: string } = {};
    const ok = await onSend(next, {
      attachments,
      sendId: id,
      keepSeparate,
      onFailed: (reason) => {
        answer.reason = reason;
      },
      onStaged: (outboxId) => {
        answer.outboxId = outboxId;
      },
    });
    if (ok !== false) {
      acceptText(draftKey, next, answer.outboxId);
    } else if (isWaiting(draftKey, next)) {
      const { reason } = answer;
      if (reason !== undefined) resends.set(draftKey, onSend);
      const refused = next;
      saveWaiting(
        draftKey,
        readWaiting(draftKey).map((text) => ({
          ...text,
          isHeld: true,
          reason: isSameText(text, refused) ? reason : text.reason,
        })),
      );
      return false;
    }
    next = readNextToSend(draftKey);
  }
  return true;
}

function startHandingOver(draftKey: string, onSend: SendReply): Promise<boolean> {
  const active = handingOver.get(draftKey);
  if (active !== undefined) return active;
  const run = (async () => {
    try {
      return await handOverWaiting(draftKey, onSend);
    } finally {
      handingOver.delete(draftKey);
      restoreWaitingTexts(draftKey, { keepSuggested: true });
      notify();
    }
  })();
  handingOver.set(draftKey, run);
  notify();
  return run;
}

/**
 * Hands over a text once the ones before it were accepted. Those that were not taken stay where
 * they are, and those left from before a restart go back in their box instead of out with it.
 */
export function sendWrittenText(
  draftKey: string,
  { id = newDraftId("reply"), ...text }: WaitingText,
  onSend: SendReply,
): Promise<boolean> {
  restoreWaitingTexts(draftKey);
  const sent = { ...text, id, sentAtMs: Date.now() };
  saveWaiting(draftKey, [...readWaiting(draftKey), sent]);
  return startHandingOver(draftKey, onSend);
}

/** Empties the box at once, and sends its text. */
export async function sendChatText(
  draftKey: string,
  saved: ReturnType<typeof useSavedReply>,
  onSend: SendReply,
): Promise<boolean> {
  const { id, text, written, attachments, keepSeparate, isSuggested } = saved;
  const sending = sendWrittenText(
    draftKey,
    { id, text, written, attachments, keepSeparate, isSuggested },
    onSend,
  );
  saved.clearSent(saved);
  return sending;
}

/** Sends a text that was not sent after all. The others of its box stay where they are. */
export function sendHeldText(draftKey: string, id: string): void {
  const onSend = resends.get(draftKey);
  if (onSend === undefined) return;
  const texts = readWaiting(draftKey).map((text) =>
    text.id === id ? { ...text, isHeld: false, reason: undefined } : text,
  );
  saveWaiting(draftKey, texts);
  void startHandingOver(draftKey, onSend);
}

/** Puts a text that was not sent back in its box. */
export function editHeldText(draftKey: string, id: string): void {
  const held = readWaiting(draftKey).find((text) => text.id === id && text.isHeld === true);
  if (held === undefined) return;
  const { text, written, attachments, keepSeparate } = held;
  removeWaiting(draftKey, held);
  restoreChatText(draftKey, { id, text, written, attachments, keepSeparate });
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
