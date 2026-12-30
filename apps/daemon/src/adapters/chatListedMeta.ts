import { sqlGet } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import {
  type ChatContainerMeta,
  readChatContainerMeta,
  updateChatContainerMeta,
} from "./chatContainerMeta.ts";
import type { ListedChatConversation } from "./chatDriver.ts";
import { readAssumedReadMs } from "./chatInboxProjection.ts";
import { markOldRepliesRead } from "./chatReadMarks.ts";

/**
 * The moment from which every message comes in. What was stored before Teams was set so is not
 * news. Of a conversation that is new here, only what was not read in Teams is.
 */
function readNotifiesAllFromMs(
  store: StoreDb,
  containerId: string,
  { known, readUpToMs }: { readonly known: ChatContainerMeta; readonly readUpToMs: number },
): number {
  if (known.providerNotifiesAllFromMs !== undefined) return known.providerNotifiesAllFromMs;
  const newest = sqlGet<{ readonly ms: number | null }>(
    store.db,
    `SELECT MAX(created_at) AS ms FROM items WHERE container_id = ?`,
    containerId,
  );
  return newest?.ms ?? readUpToMs;
}

/** Remembers what the provider's list says of a conversation, and returns what was known before. */
export function storeListedMeta(
  store: StoreDb,
  containerId: string,
  listed: ListedChatConversation,
): ChatContainerMeta {
  const known = readChatContainerMeta(store, containerId);
  const { readUpToMs, lookedAtMs } = listed;
  const assumedReadMs =
    known.assumedReadMs ?? readAssumedReadMs(store, listed.container.accountId, containerId);
  const next = {
    workspaceTeamId: listed.workspaceTeamId,
    latestMs: listed.latestMs || known.latestMs,
    providerReadMs: readUpToMs ?? known.providerReadMs,
    providerLookedAtMs: readUpToMs === undefined ? known.providerLookedAtMs : lookedAtMs,
    readMarkMs: listed.readMarkMs ?? known.readMarkMs,
    providerMuted: listed.isMuted === undefined ? known.providerMuted : listed.isMuted || undefined,
    providerNotifiesAllFromMs: listed.notifiesAll
      ? readNotifiesAllFromMs(store, containerId, {
          known,
          readUpToMs: readUpToMs ?? assumedReadMs,
        })
      : undefined,
    assumedReadMs,
  };
  const keys = Object.keys(next) as ReadonlyArray<keyof typeof next>;
  if (keys.some((key) => next[key] !== known[key])) {
    updateChatContainerMeta(store, containerId, next);
  }
  if (known.assumedReadMs === undefined) markOldRepliesRead(store, containerId);
  return known;
}
