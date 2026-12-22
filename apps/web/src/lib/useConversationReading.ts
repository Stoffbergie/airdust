import { useEffect, useSyncExternalStore } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";

function subscribeToFocus(onChange: () => void): () => void {
  window.addEventListener("focus", onChange);
  window.addEventListener("blur", onChange);
  return () => {
    window.removeEventListener("focus", onChange);
    window.removeEventListener("blur", onChange);
  };
}

/** Asks for the newest messages of a conversation when it opens. */
export function useOpenedConversation(channelId: string): void {
  useEffect(() => {
    if (channelId.length === 0) return;
    void callDaemonRpc("chat.open", { channelId }).catch(() => undefined);
  }, [channelId]);
}

/** Marks a conversation read once its newest message is on screen in the focused window. */
export function useConversationReading(options: {
  readonly channelId: string;
  readonly newestMessageId: string;
  readonly isNewestVisible: boolean;
}): void {
  const { channelId, newestMessageId, isNewestVisible } = options;
  const isFocused = useSyncExternalStore(subscribeToFocus, () => document.hasFocus());
  useEffect(() => {
    if (!isFocused || !isNewestVisible || newestMessageId.length === 0) return;
    void callDaemonRpc("chat.markRead", { channelId }).catch(() => undefined);
  }, [channelId, newestMessageId, isNewestVisible, isFocused]);
}
