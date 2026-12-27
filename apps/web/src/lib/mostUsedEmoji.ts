import { useContext, useEffect, useSyncExternalStore } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";

import { ChatPersonContext } from "./chatPersonContext.ts";

const FAVOURITES: ReadonlyArray<string> = ["👍", "❤️", "😂"];
const knownByAccount = new Map<string, ReadonlyArray<string>>();
const listeners = new Set<() => void>();
let readForChannelId = "";

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Reads them once for each conversation that opens, whichever message asks first. */
function readMostUsedEmoji(accountId: string, channelId: string): void {
  if (readForChannelId === channelId) return;
  readForChannelId = channelId;
  void callDaemonRpc<ReadonlyArray<string>>("chat.listMostUsedEmoji", { accountId })
    .then((emoji) => {
      knownByAccount.set(accountId, emoji);
      for (const listener of listeners) listener();
    })
    .catch(() => undefined);
}

/**
 * The emoji the person uses most where the open conversation is. They stay as they are until
 * another one opens, so that none moves away from under the pointer.
 */
export function useMostUsedEmoji(): ReadonlyArray<string> {
  const { accountId = "", channelId } = useContext(ChatPersonContext);
  useEffect(() => {
    if (accountId.length > 0) readMostUsedEmoji(accountId, channelId);
  }, [accountId, channelId]);
  return useSyncExternalStore(subscribe, () => knownByAccount.get(accountId) ?? FAVOURITES);
}
