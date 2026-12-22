import { useCallback, useEffect, useRef, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { ChannelDetailsView, ChatMessageView } from "@airdust/contracts";

import { toastRpcError } from "./workspaceActionHelpers.ts";
import type { NavSection } from "./workspaceTypes.ts";

const FIRST_TIMELINE_LENGTH = 60;
const OLDER_MESSAGES_STEP = 50;

interface LoadedChatBundle {
  readonly revision: number;
  readonly channelId: string;
  readonly messages: ReadonlyArray<ChatMessageView>;
  readonly replies: ReadonlyArray<ChatMessageView>;
  readonly details: ChannelDetailsView | null;
}

const EMPTY_CHAT: LoadedChatBundle = {
  revision: -1,
  channelId: "",
  messages: [],
  replies: [],
  details: null,
};

/** Resolves the active thread parent consistently across the chat loader and thread drawer. */
export function resolveThreadParent(
  selectedParentId: string | null,
  messages: ReadonlyArray<{ readonly id: string; readonly replyCount: number }>,
): string | null {
  if (selectedParentId !== null && messages.some((m) => m.id === selectedParentId)) {
    return selectedParentId;
  }
  return messages.find((m) => m.replyCount > 0)?.id ?? messages[0]?.id ?? null;
}

async function fetchActiveChatBundle(
  channelId: string,
  parentId: string | null,
  options: { readonly limit: number; readonly revision: number },
): Promise<LoadedChatBundle> {
  const { limit, revision } = options;
  const [messages, details] = await Promise.all([
    callDaemonRpc<ReadonlyArray<ChatMessageView>>("chat.getStream", { channelId, limit }),
    callDaemonRpc<ChannelDetailsView | null>("chat.getDetails", { channelId }),
  ]);
  const threadTarget = resolveThreadParent(parentId, messages);
  const replies =
    threadTarget !== null
      ? await callDaemonRpc<ReadonlyArray<ChatMessageView>>("chat.getThread", {
          channelId,
          parentId: threadTarget,
        })
      : [];
  return { revision, channelId, messages, details, replies };
}

/** Keeps the open conversation loaded, and reaches further back when asked. */
export function useChatLoader(options: {
  readonly section: NavSection;
  readonly activeChannelId: string;
  readonly activeThreadParentId: string | null;
  readonly revision: number;
}) {
  const { section, activeChannelId, activeThreadParentId, revision } = options;
  const [loaded, setLoaded] = useState<LoadedChatBundle>(EMPTY_CHAT);
  const [reach, setReach] = useState({ channelId: "", limit: FIRST_TIMELINE_LENGTH });
  const limit = reach.channelId === activeChannelId ? reach.limit : FIRST_TIMELINE_LENGTH;
  const activeRef = useRef({ channelId: activeChannelId, limit });

  useEffect(() => {
    activeRef.current = { channelId: activeChannelId, limit };
  }, [activeChannelId, limit]);

  const refreshActiveChat = useCallback(async (channelId: string, parentId: string | null) => {
    if (channelId.length === 0) {
      setLoaded(EMPTY_CHAT);
      return;
    }
    const bundle = await fetchActiveChatBundle(channelId, parentId, {
      limit: activeRef.current.limit,
      revision: -1,
    }).catch(() => null);
    if (bundle !== null && activeRef.current.channelId === channelId) setLoaded(bundle);
  }, []);

  useEffect(() => {
    if (section !== "chats" || activeChannelId.length === 0) return;
    let active = true;
    void fetchActiveChatBundle(activeChannelId, activeThreadParentId, { limit, revision })
      .then((bundle) => {
        if (active) setLoaded(bundle);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [section, activeChannelId, activeThreadParentId, limit, revision]);

  const isCurrent = activeChannelId.length > 0 && loaded.channelId === activeChannelId;
  const hasMoreStored = isCurrent && loaded.messages.length >= limit;
  const loadOlderMessages = async (): Promise<void> => {
    try {
      if (!hasMoreStored) await callDaemonRpc("chat.loadOlder", { channelId: activeChannelId });
      setReach({ channelId: activeChannelId, limit: limit + OLDER_MESSAGES_STEP });
    } catch (err) {
      toastRpcError(err, "Could not load earlier messages");
    }
  };

  return {
    chatMessages: isCurrent ? loaded.messages : [],
    threadReplies: isCurrent ? loaded.replies : [],
    channelDetails: isCurrent ? loaded.details : null,
    hasOlderMessages: hasMoreStored || (isCurrent && loaded.details?.hasOlderMessages === true),
    loadOlderMessages,
    refreshActiveChat,
  };
}
