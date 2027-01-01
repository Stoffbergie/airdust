/** How far someone in a chat has read, and when they last did when that is known. */
export interface SeenUpTo {
  readonly personId: string;
  readonly upToMs: number;
  readonly atMs?: number | undefined;
}

/** By conversation. Lives in memory only, and is asked for again when a chat is opened. */
const seenByChat = new Map<string, ReadonlyArray<SeenUpTo>>();

/** Remembers how far the others in a chat have read. Returns whether that is news. */
export function rememberSeen(containerId: string, seen: ReadonlyArray<SeenUpTo>): boolean {
  const isSame = JSON.stringify(seenByChat.get(containerId)) === JSON.stringify(seen);
  seenByChat.set(containerId, seen);
  return !isSame;
}

/** Reads how far the others in a chat have read, or nothing while that is not known. */
export const readSeen = (containerId: string): ReadonlyArray<SeenUpTo> | undefined =>
  seenByChat.get(containerId);
