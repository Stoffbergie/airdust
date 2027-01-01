import { useEffect, useState, useSyncExternalStore } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";

import { useWindowFocus } from "../../../window/useWindowFocus.ts";
import { subscribe } from "../../writing/drafts/draftStorage.ts";
import { useHasStartedReply } from "../../writing/drafts/savedDrafts.ts";
import { hasTextsInPlace } from "../../writing/editor/sendReply.ts";
import { chatDraftKey } from "../messages/chatDelivery.ts";
import type { OpenConversation } from "./useOpenChat.ts";

/** Asks for the newest messages of a conversation when it opens. */
export function useOpenedConversation(channelId: string): void {
  useEffect(() => {
    if (channelId.length === 0) return;
    void callDaemonRpc("chat.open", { channelId }).catch(() => undefined);
  }, [channelId]);
}

/** `loaded` means there are replies to show, which can take a moment to appear on screen. */
type ThreadLoadStatus = "loading" | "loaded" | "empty" | "unreachable" | "failed";

interface OpenedThreadReply {
  readonly isReached: boolean;
  readonly hasFailed: boolean;
  readonly hasReplies?: boolean;
}

interface ThreadAnswer {
  readonly ask: { readonly revision: number; readonly hasFailed: boolean };
  readonly status: ThreadLoadStatus;
  readonly hasFailed: boolean;
}

function readLoadStatus(reply: OpenedThreadReply): ThreadLoadStatus {
  if (!reply.isReached) return "unreachable";
  return reply.hasReplies === true ? "loaded" : "empty";
}

/**
 * Asks for every reply of a thread when it opens, and tells how that went. While the conversation
 * cannot be reached yet it asks again at every `revision`; the daemon makes one once it can. A
 * thread that failed to load is loaded once more that way.
 */
export function useOpenedThread(
  channelId: string,
  parentId: string,
  revision: number,
): ThreadLoadStatus {
  const [ask, setAsk] = useState({ revision, hasFailed: false });
  const [answer, setAnswer] = useState<ThreadAnswer | undefined>();
  const isWaiting = answer?.ask === ask && answer.status === "unreachable";
  if (isWaiting && ask.revision !== revision) {
    setAsk({ revision, hasFailed: answer.hasFailed });
  }
  useEffect(() => {
    let active = true;
    const { hasFailed } = ask;
    const settle = (status: ThreadLoadStatus, failed: boolean) => {
      if (active) setAnswer({ ask, status, hasFailed: failed });
    };
    callDaemonRpc<OpenedThreadReply>("chat.openThread", { channelId, parentId, hasFailed }).then(
      (reply) => settle(readLoadStatus(reply), reply.hasFailed),
      () => settle("failed", hasFailed),
    );
    return () => {
      active = false;
    };
  }, [channelId, parentId, ask]);
  return answer?.status ?? "loading";
}

/**
 * Marks a conversation, or one thread in it, read once its newest message is on screen, and again
 * with every change of `newsKey`, which is empty while there is nothing to read.
 */
export function useConversationReading(options: {
  readonly channelId: string;
  readonly threadParentId?: string | undefined;
  readonly newsKey: string;
  /** When the oldest message was written that is shown. */
  readonly shownFromMs: number | undefined;
  readonly isNewestVisible: boolean;
}): void {
  const { channelId, threadParentId, newsKey, shownFromMs, isNewestVisible } = options;
  const isFocused = useWindowFocus();
  useEffect(() => {
    if (!isFocused || !isNewestVisible || newsKey.length === 0) return;
    const marked =
      threadParentId === undefined
        ? callDaemonRpc("chat.markRead", { channelId, shownFromMs })
        : callDaemonRpc("chat.markThreadRead", { channelId, parentId: threadParentId });
    void marked.catch(() => undefined);
  }, [channelId, threadParentId, newsKey, shownFromMs, isNewestVisible, isFocused]);
}

/**
 * The picked thread, once some of it is there to show or reading it failed. One that was deleted
 * stays for as long as a reply to it is in its box, or on its way from there.
 */
export function useOpenThread(conversation: OpenConversation) {
  const { channelId, threadParentId, messages, threadMessages, loading } = conversation;
  const boxKey = chatDraftKey(channelId, threadParentId ?? undefined);
  const isWriting = useHasStartedReply(boxKey);
  const isSending = useSyncExternalStore(subscribe, () => hasTextsInPlace(boxKey));
  if (threadParentId === null) return undefined;
  const parentMessage = [...messages, ...threadMessages].find((msg) => msg.id === threadParentId);
  const replies = threadMessages.filter((msg) => msg.id !== threadParentId);
  const isThere = parentMessage !== undefined || replies.length > 0;
  const isGoneWithText = (isWriting || isSending) && conversation.threadAskedAtMs >= 0;
  return isThere || isGoneWithText || loading.hasThreadFailed
    ? { parentId: threadParentId, parentMessage, replies }
    : undefined;
}
