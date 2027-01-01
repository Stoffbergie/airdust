/** Longer than it takes until a message that is missing counts as deleted by itself. */
const REMEMBERED_MS = 60_000;

/** A message that Slack said was deleted. */
interface ToldDeletion {
  readonly channelId: string;
  readonly messageId: string;
  /** Slack leaves nothing of a reply, and a place of a message that has some. */
  readonly isReply: boolean;
}

let told: ReadonlyArray<ToldDeletion & { readonly atMs: number }> = [];

function listTold(): typeof told {
  const fromMs = performance.now() - REMEMBERED_MS;
  return told.filter(({ atMs }) => atMs >= fromMs);
}

/** Remembers that Slack said a message was deleted. */
export function noteToldDeletion(deletion: ToldDeletion): void {
  told = [...listTold(), { ...deletion, atMs: performance.now() }];
}

/** Whether Slack said that a message was deleted, so one that is missing is not just too new. */
export function isToldDeleted(channelId: string, messageId: string): boolean {
  return listTold().some(
    (deletion) => deletion.channelId === channelId && deletion.messageId === messageId,
  );
}

/** Lists the replies Slack said were deleted, as their threads can be older than what is read. */
export function listToldReplies(channelId: string): ReadonlyArray<string> {
  return listTold()
    .filter((deletion) => deletion.channelId === channelId && deletion.isReply)
    .map(({ messageId }) => messageId);
}
