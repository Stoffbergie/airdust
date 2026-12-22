import { toast } from "@ui-sdk/react/toast";
import { useEffect, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { ChannelDetailsView, ChatMessageView } from "@airdust/contracts";

import { toastRpcError } from "./workspaceActionHelpers.ts";
import type { FocusedChatMessage, NavSection } from "./workspaceTypes.ts";

const FIRST_TIMELINE_LENGTH = 60;
const OLDER_MESSAGES_STEP = 50;

interface LoadedChatBundle {
  readonly revision: number;
  readonly channelId: string;
  readonly openedMessage: FocusedChatMessage | null;
  readonly messages: ReadonlyArray<ChatMessageView>;
  /** Whether earlier messages can be shown without downloading them. */
  readonly hasMoreStored: boolean;
  readonly threadParentId: string | null;
  readonly replies: ReadonlyArray<ChatMessageView>;
  readonly details: ChannelDetailsView | null;
}

const EMPTY_CHAT: LoadedChatBundle = {
  revision: -1,
  channelId: "",
  openedMessage: null,
  messages: [],
  hasMoreStored: false,
  threadParentId: null,
  replies: [],
  details: null,
};

/** Resolves the active thread parent consistently across the chat loader and thread drawer. */
export function resolveThreadParent(
  selectedParentId: string | null,
  messages: ReadonlyArray<{ readonly id: string; readonly replyCount: number }>,
): string | null {
  if (selectedParentId !== null && messages.length > 0) return selectedParentId;
  return messages.find((m) => m.replyCount > 0)?.id ?? messages[0]?.id ?? null;
}

/** Keeps the newest messages up to a limit, or as many as it takes to include an opened one. */
function takeNewestMessages(
  messages: ReadonlyArray<ChatMessageView>,
  limit: number,
  reachesMessageId: string | undefined,
): Pick<LoadedChatBundle, "messages" | "hasMoreStored"> {
  const reachedIndex = messages.findIndex((message) => message.id === reachesMessageId);
  const countToReached = reachedIndex === -1 ? 0 : messages.length - reachedIndex;
  const shown = messages.slice(-Math.max(limit, countToReached));
  return { messages: shown, hasMoreStored: messages.length > shown.length };
}

async function fetchActiveChatBundle(options: {
  readonly channelId: string;
  readonly parentId: string | null;
  readonly limit: number;
  readonly openedMessage: FocusedChatMessage | null;
  readonly revision: number;
}): Promise<LoadedChatBundle> {
  const { channelId, parentId, limit, openedMessage, revision } = options;
  const reachesMessageId = openedMessage?.threadParentId ?? openedMessage?.messageId;
  const [stored, details] = await Promise.all([
    callDaemonRpc<ReadonlyArray<ChatMessageView>>("chat.getStream", {
      channelId,
      limit: limit + 1,
      reachesMessageId,
    }),
    callDaemonRpc<ChannelDetailsView | null>("chat.getDetails", { channelId }),
  ]);
  const newest = takeNewestMessages(stored, limit, reachesMessageId);
  const threadParentId = resolveThreadParent(parentId, newest.messages);
  const replies =
    threadParentId !== null
      ? await callDaemonRpc<ReadonlyArray<ChatMessageView>>("chat.getThread", {
          channelId,
          parentId: threadParentId,
        })
      : [];
  return { revision, channelId, openedMessage, ...newest, threadParentId, details, replies };
}

/** Downloads earlier messages of a conversation, and says so when that failed. */
async function downloadOlderMessages(channelId: string): Promise<boolean> {
  try {
    await callDaemonRpc("chat.loadOlder", { channelId });
    return true;
  } catch (err) {
    toastRpcError(err, "Could not load earlier messages");
    return false;
  }
}

/**
 * How many messages to show during one visit to a conversation. Every visit starts over, and
 * opening another message during a visit never shows fewer, so the reader keeps their place.
 */
function useTimelineLimit(
  visit: { readonly channelId: string; readonly openedMessage: FocusedChatMessage | null },
  shownCount: number,
) {
  const { channelId, openedMessage } = visit;
  const [reach, setReach] = useState({ channelId, openedMessage, limit: FIRST_TIMELINE_LENGTH });
  const isSameVisit = reach.channelId === channelId;
  if (!isSameVisit || reach.openedMessage !== openedMessage) {
    const limit = isSameVisit ? Math.max(reach.limit, shownCount) : FIRST_TIMELINE_LENGTH;
    setReach({ channelId, openedMessage, limit });
  }
  const showOlder = () => {
    const limit = Math.max(reach.limit, shownCount + OLDER_MESSAGES_STEP);
    setReach((latest) => (latest === reach ? { ...reach, limit } : latest));
  };
  return { limit: reach.limit, showOlder };
}

/**
 * Whether messages after an opened one still have to be downloaded before it can be shown. Says
 * once why an opened message is not there.
 */
function useUnreachedMessageNotice(
  loaded: LoadedChatBundle,
  openedMessage: FocusedChatMessage | null,
): boolean {
  const parentId = openedMessage?.threadParentId ?? null;
  const isReply = parentId !== null;
  const shownMessages = isReply ? loaded.replies : loaded.messages;
  const isInOtherThread = isReply && loaded.threadParentId !== parentId;
  const isAbsent =
    openedMessage !== null &&
    loaded.openedMessage === openedMessage &&
    !isInOtherThread &&
    !shownMessages.some((message) => message.id === openedMessage.messageId);
  const isUnreached = isAbsent && !isReply && loaded.details?.hasOlderMessages === true;
  const absentMessage = isAbsent ? openedMessage : null;
  useEffect(() => {
    if (absentMessage === null) return;
    toast(
      isUnreached
        ? "This message is further back. Show earlier messages to reach it."
        : "This message is no longer available.",
    );
  }, [absentMessage, isUnreached]);
  return isUnreached;
}

/** Keeps the open conversation loaded, and reaches further back when asked. */
export function useChatLoader(options: {
  readonly section: NavSection;
  readonly activeChannelId: string;
  readonly activeThreadParentId: string | null;
  readonly openedMessage: FocusedChatMessage | null;
  readonly revision: number;
}) {
  const { section, activeChannelId, activeThreadParentId, openedMessage, revision } = options;
  const visitedChannelId = section === "chats" ? activeChannelId : "";
  const [loaded, setLoaded] = useState<LoadedChatBundle>(EMPTY_CHAT);
  const isUnreached = useUnreachedMessageNotice(loaded, openedMessage);
  const current = loaded.channelId === activeChannelId ? loaded : EMPTY_CHAT;
  const threadParentId = resolveThreadParent(activeThreadParentId, current.messages);
  const { limit, showOlder } = useTimelineLimit(
    { channelId: visitedChannelId, openedMessage },
    current.messages.length,
  );

  useEffect(() => {
    if (visitedChannelId.length === 0) return;
    let active = true;
    void fetchActiveChatBundle({
      channelId: visitedChannelId,
      parentId: activeThreadParentId,
      limit,
      openedMessage,
      revision,
    })
      .then((bundle) => {
        if (active) setLoaded(bundle);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [visitedChannelId, activeThreadParentId, limit, openedMessage, revision]);

  const loadOlderMessages = async (): Promise<void> => {
    const needsDownload = isUnreached || !current.hasMoreStored;
    const hasDownloaded = needsDownload && (await downloadOlderMessages(activeChannelId));
    if (hasDownloaded || current.hasMoreStored) showOlder();
  };

  return {
    chatMessages: current.messages,
    threadReplies: current.threadParentId === threadParentId ? current.replies : [],
    channelDetails: current.details,
    hasOlderMessages: current.hasMoreStored || current.details?.hasOlderMessages === true,
    loadOlderMessages,
  };
}
