import { MAX_MERGED_BYTES, totalFileBytes } from "../drafts/restoreDraft.ts";
import { EMPTY_REPLY, type SavedReply } from "../drafts/savedDrafts.ts";
import type { WaitingText } from "./sendReply.ts";

/** Puts texts behind each other, each to come back once the one before it is gone. */
export function toSetAsideChain(entries: ReadonlyArray<WaitingText>): SavedReply | undefined {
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
      answered: entry.answered,
      setAside: tail,
    };
  }
  return tail;
}

/** Whether a text comes back alone, because it has files or answers one message. */
function isFixed({ attachments = [], keepSeparate, answered }: WaitingText): boolean {
  return attachments.length > 0 || keepSeparate === true || answered !== undefined;
}

/** Picks the texts that come back in the box as one, and those that wait behind it. */
export function splitWaitingForRestore(
  waiting: ReadonlyArray<WaitingText>,
  currentBytes: number,
): { readonly merged: ReadonlyArray<WaitingText>; readonly overflow: ReadonlyArray<WaitingText> } {
  const merged: Array<WaitingText> = [];
  let bytes = currentBytes;
  const firstFixed = waiting[0] !== undefined && isFixed(waiting[0]);
  for (const entry of waiting) {
    const entryBytes = totalFileBytes(entry.attachments ?? []);
    const keepSeparate = firstFixed || isFixed(entry);
    if (merged.length > 0 && (keepSeparate || bytes + entryBytes > MAX_MERGED_BYTES)) break;
    merged.push(entry);
    bytes += entryBytes;
  }
  return { merged, overflow: waiting.slice(merged.length) };
}
