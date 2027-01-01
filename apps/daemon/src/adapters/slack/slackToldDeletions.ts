/** Longer than it takes until a message that is missing counts as deleted by itself. */
const REMEMBERED_MS = 60_000;

/** When Slack said that a message was deleted, by its conversation and id. */
const toldAtMs = new Map<string, number>();

function toKey(channelId: string, messageId: string): string {
  return `${channelId}:${messageId}`;
}

/** Remembers that Slack said a message was deleted. */
export function noteToldDeletion(channelId: string, messageId: string): void {
  const nowMs = performance.now();
  for (const [key, atMs] of toldAtMs) {
    if (nowMs - atMs > REMEMBERED_MS) toldAtMs.delete(key);
  }
  toldAtMs.set(toKey(channelId, messageId), nowMs);
}

/** Whether Slack said that a message was deleted, so one that is missing is not just too new. */
export function isToldDeleted(channelId: string, messageId: string): boolean {
  return toldAtMs.has(toKey(channelId, messageId));
}
