import type { ChatSourceId } from "@airdust/contracts";

import { querySourceConfigs } from "../store/AgentDraftQueries.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import {
  type ChatContainerMeta,
  readChatContainerMeta,
  updateChatContainerMeta,
} from "./chatContainerMeta.ts";
import type { ListedChatConversation } from "./chatDriver.ts";
import { readAssumedReadMs, readConnectedAtMs } from "./chatInboxProjection.ts";
import { markOldRepliesRead } from "./chatReadMarks.ts";

/**
 * The moment from which every message comes in. What was there before Teams was set so is not news.
 * Of a conversation that is new here, what was not read in Teams is, if they want unread messages
 * from before the source was connected.
 */
function readNotifiesAllFromMs(
  store: StoreDb,
  source: ChatSourceId,
  { known, readUpToMs }: { readonly known: ChatContainerMeta; readonly readUpToMs: number },
): number {
  const knownFromMs = known.providerNotifiesAllFromMs ?? known.latestMs;
  if (knownFromMs !== undefined) return knownFromMs;
  if (querySourceConfigs(store.db)[source].startMode === "unread") return readUpToMs;
  return Math.max(readUpToMs, readConnectedAtMs(store, source));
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
      ? readNotifiesAllFromMs(store, listed.container.source, {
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
