import { parseJsonSafe, sqlAll, sqlGet } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import type { ChatNotifyChoice } from "../store/list/chatNotify.ts";
import { READ_FLAG } from "../store/list/shownInChannel.ts";
import type { ChatMessagePage, ChatPosition } from "../sync/chatDriver.ts";

/** A read mark that did not reach the provider yet. */
export interface OwedRead {
  readonly newest: ChatPosition;
  /** Not sent before, so that putting a row away can be undone. */
  readonly dueAtMs: number;
}

/** A reaction of somebody else that brought a conversation into the inbox. */
export interface InboxReaction {
  readonly atMs: number;
  /** Moment of the last message the inbox row had been for, as newer ones still come in. */
  readonly afterMs: number;
  /** Who reacted, when it is known. */
  readonly by?: string | undefined;
}

/** What the sync remembers about one Teams or Slack conversation, kept in `containers.meta_json`. */
export interface ChatContainerMeta {
  readonly workspaceTeamId?: string | undefined;
  /** Provider's marker for the newest activity already downloaded. */
  readonly activityKey?: string | undefined;
  readonly latestMs?: number | undefined;
  /** Moment of the newest message while it is known from the list but not downloaded yet. */
  readonly undownloadedMs?: number | undefined;
  /** How far the person has read in Teams or Slack itself. */
  readonly providerReadMs?: number | undefined;
  /** When they read it there, if the provider says. */
  readonly providerLookedAtMs?: number | undefined;
  /** Where the person's own read mark stands, when `providerReadMs` can move on without them. */
  readonly readMarkMs?: number | undefined;
  /** How far Airdust last asked Teams or Slack to mark it read. */
  readonly sentReadMs?: number | undefined;
  /**
   * What was read or put away here and Teams, Slack or WhatsApp still has to hear, by the id of the
   * thread, or of the conversation for what is not in one.
   */
  readonly owedReads?: Readonly<Record<string, OwedRead | undefined>> | undefined;
  /** How far the person has read in Airdust. */
  readonly localReadMs?: number | undefined;
  /** When the person last had it open in Airdust. */
  readonly localLookedAtMs?: number | undefined;
  /** Taken as read while neither place says: everything from before the account was first synced. */
  readonly assumedReadMs?: number | undefined;
  /** Moment of the last message whose inbox row was read or put away before a newer one came. */
  readonly inboxDoneMs?: number | undefined;
  /** Moment of the last message whose inbox row was put away before a newer one came. */
  readonly inboxPutAwayMs?: number | undefined;
  /** Moment of the last message outside a thread whose inbox row was done before a newer one came. */
  readonly inboxReadMs?: number | undefined;
  /** The reaction its inbox row is for, while that row says it came at the same moment. */
  readonly reaction?: InboxReaction | undefined;
  /** How far Teams or Slack had it read, or was asked to, when the inbox row was marked unread. */
  readonly keptUnreadAtMs?: number | undefined;
  /** The message whose inbox row was marked unread. */
  readonly keptUnreadId?: string | undefined;
  /** Stored messages have no gaps between these two moments. */
  readonly completeFromMs?: number | undefined;
  readonly completeToMs?: number | undefined;
  /** Where that began before older messages, which had been read, were cleaned up. */
  readonly cleanedFromMs?: number | undefined;
  /** The conversation was read past messages between these moments that were not here yet. */
  readonly skippedFromMs?: number | undefined;
  readonly skippedToMs?: number | undefined;
  /** Moment back to which unread messages were looked for beyond the first page. */
  readonly unreadSearchedFromMs?: number | undefined;
  /** When its members were last read, and whether that was all of them. */
  readonly membersReadAtMs?: number | undefined;
  readonly hasAllMembers?: boolean | undefined;
  /** What the person chose to see of it in the inbox. */
  readonly notify?: ChatNotifyChoice | undefined;
  /** True when muted in Teams or Slack itself. */
  readonly providerMuted?: boolean | undefined;
  /** Set while Teams itself notifies of every message: later ones than this moment all come in. */
  readonly providerNotifiesAllFromMs?: number | undefined;
  /** Set while it is a channel that is not muted there: later posts than this moment come in. */
  readonly postsFromMs?: number | undefined;
  /**
   * Set while it is a group or direct message that is not muted there: of a group, later messages
   * than this moment all come in.
   */
  readonly everyMessageFromMs?: number | undefined;
  /** Whether it was looked at how many people a group has. */
  readonly isGroupSizeKnown?: boolean | undefined;
  /** Set while it is a group of a few people: later messages than this moment make a notification. */
  readonly smallGroupFromMs?: number | undefined;
  /** Up to when it was one, once it has grown. */
  readonly smallGroupToMs?: number | undefined;
  /** What was stored when its size was first asked for in vain. */
  readonly sizeWantedFromMs?: number | undefined;
  /** When no changed thread was left to read. */
  readonly threadsReadAtMs?: number | undefined;
}

/** Reads what the sync remembers about a conversation. */
export function readChatContainerMeta(store: StoreDb, containerId: string): ChatContainerMeta {
  const row = sqlGet<{ readonly meta_json: string }>(
    store.db,
    `SELECT meta_json FROM containers WHERE id = ?`,
    containerId,
  );
  return parseJsonSafe<ChatContainerMeta>(row?.meta_json, {});
}

/** Reads what the sync remembers about each conversation of an account. */
export function readAccountChatMetas(
  store: StoreDb,
  accountId: string,
): ReadonlyMap<string, ChatContainerMeta> {
  const rows = sqlAll<{ readonly id: string; readonly meta_json: string }>(
    store.db,
    `SELECT id, meta_json FROM containers WHERE account_id = ?`,
    accountId,
  );
  return new Map(rows.map((row) => [row.id, parseJsonSafe<ChatContainerMeta>(row.meta_json, {})]));
}

/** Updates part of what the sync remembers about a conversation. */
export function updateChatContainerMeta(
  store: StoreDb,
  containerId: string,
  patch: ChatContainerMeta,
): void {
  const known = readChatContainerMeta(store, containerId);
  const before = JSON.stringify(known);
  const after = JSON.stringify({ ...known, ...patch });
  if (after === before) return;
  store.db.prepare(`UPDATE containers SET meta_json = ? WHERE id = ?`).run(after, containerId);
}

/** Up to which message an inbox row has come. The moment of a reaction says nothing about that. */
export function readRowMessageMs(meta: ChatContainerMeta, arrivedAtMs: number): number {
  const { reaction } = meta;
  return reaction?.atMs === arrivedAtMs ? reaction.afterMs : arrivedAtMs;
}

/**
 * Remembers whether an inbox row was read or put away, before it moves on to a newer message.
 * Returns whether that message has to be unread, because the person marked the row unread. The one
 * they marked was read before, and stays read once the mark moves on.
 */
export function noteInboxRowLeft(store: StoreDb, containerId: string, inboxId: string): boolean {
  const row = sqlGet<{
    readonly target_id: string;
    readonly arrived_at: number;
    readonly thread_id: string;
    readonly unread: number;
    readonly is_put_away: number;
  }>(
    store.db,
    `SELECT target_id, arrived_at, thread_id, unread,
            state NOT IN ('open', 'snoozed') AS is_put_away
     FROM inbox_items WHERE id = ?`,
    inboxId,
  );
  if (row === undefined) return false;
  const isUnread = row.is_put_away === 0 && row.unread === 1;
  const meta = readChatContainerMeta(store, containerId);
  const isKeptUnread = isUnread && isChatInboxKeptUnread(meta);
  const wasRead = !isUnread || (isKeptUnread && meta.keptUnreadId === row.target_id);
  if (wasRead) {
    store.db
      .prepare(`UPDATE items SET flags_mask = flags_mask | ? WHERE id = ?`)
      .run(READ_FLAG, row.target_id);
  }
  if (isUnread) return isKeptUnread;
  const messageMs = readRowMessageMs(meta, row.arrived_at);
  updateChatContainerMeta(store, containerId, {
    inboxDoneMs: Math.max(meta.inboxDoneMs ?? 0, messageMs),
    keptUnreadAtMs: undefined,
  });
  if (row.is_put_away === 1) {
    updateChatContainerMeta(store, containerId, { inboxPutAwayMs: messageMs });
  }
  if (row.thread_id === containerId) {
    updateChatContainerMeta(store, containerId, { inboxReadMs: messageMs });
  }
  return false;
}

function readMarkMsOf(meta: ChatContainerMeta): number {
  return meta.readMarkMs ?? meta.providerReadMs ?? 0;
}

/** Remembers that the person marked an inbox row unread, or forgets it once they mark it read. */
export function noteChatInboxMark(store: StoreDb, inboxId: string, unread: boolean): void {
  const prefix = "chat-inbox:";
  if (!inboxId.startsWith(prefix)) return;
  const containerId = inboxId.slice(prefix.length);
  const meta = readChatContainerMeta(store, containerId);
  const readMs = Math.max(readMarkMsOf(meta), meta.sentReadMs ?? 0);
  const row = sqlGet<{ readonly target_id: string }>(
    store.db,
    `SELECT target_id FROM inbox_items WHERE id = ?`,
    inboxId,
  );
  updateChatContainerMeta(store, containerId, {
    keptUnreadAtMs: unread ? readMs : undefined,
    keptUnreadId: row?.target_id,
  });
}

/** Tells whether an inbox row was marked unread and nothing further was read since. */
export function isChatInboxKeptUnread(meta: ChatContainerMeta): boolean {
  return readMarkMsOf(meta) <= (meta.keptUnreadAtMs ?? -1);
}

/** The latest moment the person has read up to, in either place, or else the assumed one. */
export function chatReadUpToMs(meta: ChatContainerMeta): number | undefined {
  const known = [meta.providerReadMs, meta.localReadMs].filter((ms) => ms !== undefined);
  return known.length > 0 ? Math.max(...known) : meta.assumedReadMs;
}

/**
 * When the person last looked at the conversation, in either place. Nothing when they read on where
 * the provider does not say when.
 */
export function chatLookedAtMs(meta: ChatContainerMeta): number | undefined {
  const { providerLookedAtMs, localLookedAtMs, localReadMs = 0 } = meta;
  const seenHereMs = Math.max(localReadMs, localLookedAtMs ?? 0);
  if (providerLookedAtMs === undefined && readMarkMsOf(meta) > seenHereMs) return undefined;
  const known = [providerLookedAtMs, localLookedAtMs].filter((ms) => ms !== undefined);
  return known.length > 0 ? Math.max(...known) : undefined;
}

/** Whether no message since a moment is missing. Ones that were cleaned up had been read. */
export function isCompleteSince({ completeFromMs, cleanedFromMs }: ChatContainerMeta, ms: number) {
  return Math.min(completeFromMs ?? Infinity, cleanedFromMs ?? Infinity) <= ms;
}

/** Whether every message since the read mark in Teams or Slack itself is here. */
export function isCompleteSinceReadMark(meta: ChatContainerMeta): boolean {
  return isCompleteSince(meta, meta.providerReadMs ?? meta.assumedReadMs ?? 0);
}

/**
 * Adds the times a download covers to those of the ones before it, when they meet. One that starts
 * over stands alone, and unread messages have to be looked for again.
 */
export function extendCompleteRange(
  meta: ChatContainerMeta,
  page: ChatMessagePage,
): ChatContainerMeta {
  if (page.completeFromMs === Infinity) return meta;
  const timeline = page.messages.filter((message) => message.parentExternalId === undefined);
  const newestMs = timeline.reduce((newest, { createdAtMs }) => Math.max(newest, createdAtMs), 0);
  const startsOver = page.startsOver === true;
  const reachesStored = !startsOver && page.completeFromMs <= (meta.completeToMs ?? -Infinity);
  const storedFromMs = reachesStored ? meta.completeFromMs : undefined;
  return {
    completeFromMs: Math.min(page.completeFromMs, storedFromMs ?? page.completeFromMs),
    completeToMs: Math.max(newestMs, meta.completeToMs ?? 0),
    cleanedFromMs: reachesStored ? meta.cleanedFromMs : undefined,
    unreadSearchedFromMs: startsOver ? undefined : meta.unreadSearchedFromMs,
  };
}
