// @effect-diagnostics globalDate:off
import { sqlGet } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import { querySourceConfigs } from "../../agents/store/drafts/AgentDraftQueries.ts";
import { readAssumedReadMs, readConnectedAtMs } from "../../inbox/chatInboxProjection.ts";
import { markOldRepliesRead } from "../reading/chatReadMarks.ts";
import type { ListedChatConversation } from "../sync/chatDriver.ts";
import {
  type ChatContainerMeta,
  readChatContainerMeta,
  updateChatContainerMeta,
} from "./chatContainerMeta.ts";

type ReachStarts = Pick<
  ChatContainerMeta,
  "providerNotifiesAllFromMs" | "postsFromMs" | "everyMessageFromMs"
>;

function readNewestStoredMs(store: StoreDb, containerId: string): number | undefined {
  const newest = sqlGet<{ readonly ms: number | null }>(
    store.db,
    `SELECT MAX(created_at) AS ms FROM items WHERE container_id = ?`,
    containerId,
  );
  return newest?.ms ?? undefined;
}

interface ListedReach {
  readonly listed: ListedChatConversation;
  readonly known: ChatContainerMeta;
  readonly readUpToMs: number;
  /** Undefined while the provider did not say. */
  readonly isMuted: boolean | undefined;
  /** Whether the person left it before and is in it again. */
  readonly isBack: boolean;
}

/**
 * Reads up to where a conversation holds no news when more begins to come in. What was there before
 * that is not news, nor is what came while it was muted. Of a conversation that is new here, what
 * was not read in its own app is, if they want unread messages from before the source was
 * connected.
 */
function readNoNewsMs(
  store: StoreDb,
  containerId: string,
  { listed, known, readUpToMs }: ListedReach,
): number {
  const { source } = listed.container;
  const newestMs = Math.max(known.latestMs ?? 0, readNewestStoredMs(store, containerId) ?? 0);
  if (known.providerMuted === true) return Math.max(newestMs, listed.latestMs || Date.now());
  if (newestMs > 0) return newestMs;
  if (querySourceConfigs(store.db)[source].startMode === "unread") return readUpToMs;
  return Math.max(readUpToMs, readConnectedAtMs(store, source));
}

/**
 * Reads the same for the posts of a channel. Those from before the person joined it are not news
 * either, which only its app can tell. When that does not say what was read of a channel that is
 * new here and has something newer than the connection, nothing that is there is news.
 */
function readNoNewPostsMs(store: StoreDb, containerId: string, reach: ListedReach): number {
  const { listed, known, isBack } = reach;
  const listedMs = listed.latestMs || Date.now();
  if (isBack) return listedMs;
  const isJoined =
    !listed.readUpToMs &&
    known.latestMs === undefined &&
    listedMs > readConnectedAtMs(store, listed.container.source);
  if (isJoined && readNewestStoredMs(store, containerId) === undefined) return listedMs;
  return readNoNewsMs(store, containerId, reach);
}

/** Reads from when the posts of a channel come in by default, if they do. */
function readPostsFromMs(
  store: StoreDb,
  containerId: string,
  reach: ListedReach,
): number | undefined {
  const { known, isMuted, isBack } = reach;
  const knownMs = isBack ? undefined : known.postsFromMs;
  const bringsPosts = isMuted === false || (isMuted === undefined && knownMs !== undefined);
  return bringsPosts ? (knownMs ?? readNoNewPostsMs(store, containerId, reach)) : undefined;
}

/** Reads the moments after which more than mentions comes in by default. */
function readReachStarts(store: StoreDb, containerId: string, reach: ListedReach): ReachStarts {
  const { listed, known, isMuted } = reach;
  const isChannel = listed.container.kind === "channel";
  const readFromNow = (knownMs: number | undefined) =>
    knownMs ?? readNoNewsMs(store, containerId, reach);
  return {
    providerNotifiesAllFromMs:
      listed.notifiesAll === true ? readFromNow(known.providerNotifiesAllFromMs) : undefined,
    postsFromMs: isChannel ? readPostsFromMs(store, containerId, reach) : undefined,
    everyMessageFromMs:
      !isChannel && isMuted !== true ? readFromNow(known.everyMessageFromMs) : undefined,
  };
}

function hasSameReach(a: ReachStarts, b: ReachStarts): boolean {
  const isSame = (key: keyof ReachStarts) => (a[key] === undefined) === (b[key] === undefined);
  return (
    isSame("providerNotifiesAllFromMs") && isSame("postsFromMs") && isSame("everyMessageFromMs")
  );
}

/**
 * Remembers what the provider's list says of a conversation. Returns what was known before, and
 * whether other messages than until now come in by default.
 */
export function storeListedMeta(
  store: StoreDb,
  containerId: string,
  listed: ListedChatConversation,
  isBack: boolean,
): { readonly known: ChatContainerMeta; readonly hasNewReach: boolean } {
  const known = readChatContainerMeta(store, containerId);
  const { readUpToMs, lookedAtMs } = listed;
  const assumedReadMs =
    known.assumedReadMs ?? readAssumedReadMs(store, listed.container.accountId, containerId);
  const isMuted = listed.isMuted ?? known.providerMuted;
  const next = {
    workspaceTeamId: listed.workspaceTeamId,
    latestMs: listed.latestMs || known.latestMs,
    providerReadMs: readUpToMs ?? known.providerReadMs,
    providerLookedAtMs: readUpToMs === undefined ? known.providerLookedAtMs : lookedAtMs,
    readMarkMs: listed.readMarkMs ?? known.readMarkMs,
    providerMuted: isMuted || undefined,
    ...readReachStarts(store, containerId, {
      listed,
      known,
      readUpToMs: readUpToMs ?? assumedReadMs,
      isMuted,
      isBack,
    }),
    assumedReadMs,
  };
  const keys = Object.keys(next) as ReadonlyArray<keyof typeof next>;
  if (keys.some((key) => next[key] !== known[key])) {
    updateChatContainerMeta(store, containerId, next);
  }
  if (known.assumedReadMs === undefined) markOldRepliesRead(store, containerId);
  return { known, hasNewReach: !hasSameReach(known, next) };
}
