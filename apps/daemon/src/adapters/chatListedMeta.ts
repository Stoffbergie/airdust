// @effect-diagnostics globalDate:off
import { querySourceConfigs } from "../store/AgentDraftQueries.ts";
import { sqlGet } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import {
  type ChatContainerMeta,
  readChatContainerMeta,
  updateChatContainerMeta,
} from "./chatContainerMeta.ts";
import type { ListedChatConversation } from "./chatDriver.ts";
import { readAssumedReadMs, readConnectedAtMs } from "./chatInboxProjection.ts";
import { markOldRepliesRead } from "./chatReadMarks.ts";

type ReachStarts = Pick<ChatContainerMeta, "providerNotifiesAllFromMs" | "postsFromMs">;

function readNewestStoredMs(store: StoreDb, containerId: string): number | undefined {
  const newest = sqlGet<{ readonly ms: number | null }>(
    store.db,
    `SELECT MAX(created_at) AS ms FROM items WHERE container_id = ?`,
    containerId,
  );
  return newest?.ms ?? undefined;
}

/**
 * Reads the moments after which more than mentions comes in by default. What was there before that
 * began is not news, nor is what came while it was muted. Of a conversation that is new here, what
 * was not read in its own app is, if they want unread messages from before the source was
 * connected. When that app does not say what was read, nothing that is there already is.
 */
function readReachStarts(
  store: StoreDb,
  containerId: string,
  {
    listed,
    known,
    readUpToMs,
    isMuted,
  }: {
    readonly listed: ListedChatConversation;
    readonly known: ChatContainerMeta;
    readonly readUpToMs: number;
    readonly isMuted: boolean;
  },
): ReachStarts {
  const { source, kind } = listed.container;
  const readNowMs = () => {
    const newestMs = Math.max(known.latestMs ?? 0, readNewestStoredMs(store, containerId) ?? 0);
    if (known.providerMuted === true) return Math.max(newestMs, listed.latestMs);
    if (newestMs > 0) return newestMs;
    if (!listed.readUpToMs) return listed.latestMs || Date.now();
    if (querySourceConfigs(store.db)[source].startMode === "unread") return readUpToMs;
    return Math.max(readUpToMs, readConnectedAtMs(store, source));
  };
  const readStart = (isOn: boolean, knownMs: number | undefined) =>
    isOn ? (knownMs ?? readNowMs()) : undefined;
  return {
    providerNotifiesAllFromMs: readStart(
      listed.notifiesAll === true,
      known.providerNotifiesAllFromMs,
    ),
    postsFromMs: readStart(kind === "channel" && !isMuted, known.postsFromMs),
  };
}

function hasSameReach(a: ReachStarts, b: ReachStarts): boolean {
  const isSame = (key: keyof ReachStarts) => (a[key] === undefined) === (b[key] === undefined);
  return isSame("providerNotifiesAllFromMs") && isSame("postsFromMs");
}

/**
 * Remembers what the provider's list says of a conversation. Returns what was known before, and
 * whether other messages than until now come in by default.
 */
export function storeListedMeta(
  store: StoreDb,
  containerId: string,
  listed: ListedChatConversation,
): { readonly known: ChatContainerMeta; readonly hasNewReach: boolean } {
  const known = readChatContainerMeta(store, containerId);
  const { readUpToMs, lookedAtMs } = listed;
  const assumedReadMs =
    known.assumedReadMs ?? readAssumedReadMs(store, listed.container.accountId, containerId);
  const isMuted = listed.isMuted ?? known.providerMuted ?? false;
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
