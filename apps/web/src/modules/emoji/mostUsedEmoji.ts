import { useCallback, useContext, useSyncExternalStore } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";

import { ChatPersonContext } from "../chat/people/chatPersonContext.ts";

interface OpenedChat {
  readonly channelId: string;
  readonly emoji: ReadonlyArray<string>;
}

const FAVOURITES: ReadonlyArray<string> = ["👍", "❤️", "😂"];
const NOT_READ: ReadonlyArray<string> = [];
const listeners = new Set<() => void>();
let openedChat: OpenedChat | undefined;

/** Reads them once for the conversation that opens, whichever message asks first. */
async function readMostUsedEmoji(accountId: string, channelId: string): Promise<void> {
  const asked: OpenedChat = { channelId, emoji: NOT_READ };
  openedChat = asked;
  const emoji = await callDaemonRpc<ReadonlyArray<string>>("chat.listMostUsedEmoji", {
    accountId,
  }).catch(() => FAVOURITES);
  if (openedChat !== asked) return;
  openedChat = { channelId, emoji };
  for (const listener of listeners) listener();
}

/**
 * The emoji the person uses most where the open conversation is, or none until they are read. Then
 * they stay as they are for as long as it is open, so that none changes under the pointer.
 */
export function useMostUsedEmoji(): ReadonlyArray<string> {
  const { accountId = "", channelId } = useContext(ChatPersonContext);
  const subscribe = useCallback(
    (listener: () => void) => {
      listeners.add(listener);
      if (openedChat?.channelId !== channelId) void readMostUsedEmoji(accountId, channelId);
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) openedChat = undefined;
      };
    },
    [accountId, channelId],
  );
  return useSyncExternalStore(subscribe, () =>
    openedChat?.channelId === channelId ? openedChat.emoji : NOT_READ,
  );
}
