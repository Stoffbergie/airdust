import type { FirstReadCount } from "@airdust/contracts";

/** What `noteFirstReadCount` calls all of Apple Mail. A chat account goes by its own id. */
export const MAIL_COUNT_ID = "mail";

/** Lives in memory only. It is for the window that waits for everything to be read once. */
const counts = new Map<string, FirstReadCount>();

/** Notes how many of its emails or chats a source has read, of the ones it found. */
export function noteFirstReadCount(id: string, count: FirstReadCount): void {
  counts.set(id, count);
}

export function readFirstReadCount(id: string): FirstReadCount | undefined {
  return counts.get(id);
}

export function readFirstReadCounts(): Record<string, FirstReadCount> {
  return Object.fromEntries(counts);
}
