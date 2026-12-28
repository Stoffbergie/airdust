import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";

import type { OpenConversation } from "./useOpenChat.ts";
import { useWindowFocus } from "./useWindowFocus.ts";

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
 * Marks a conversation that was clicked read, with every thread in it. Waits until it is loaded, so
 * the conversation can still tell what was unread, and goes before the mark for being on screen,
 * which leaves threads out. A click ends when another conversation is shown.
 */
export function useClickedConversationReading({
  channelId,
  isCurrentVisitLoaded,
  isOpened,
}: Pick<OpenConversation, "channelId" | "isCurrentVisitLoaded" | "isOpened">): (
  channelId: string,
) => void {
  const [click, setClick] = useState<{ readonly channelId: string } | null>(null);
  const sentClick = useRef<typeof click>(null);
  if (click !== null && click.channelId !== channelId) setClick(null);
  const isShown = isCurrentVisitLoaded && isOpened;
  const shownClick = click?.channelId === channelId && isShown ? click : null;
  useLayoutEffect(() => {
    if (shownClick === null || shownClick === sentClick.current) return;
    sentClick.current = shownClick;
    const clicked = { channelId: shownClick.channelId, includeThreads: true };
    void callDaemonRpc("chat.markRead", clicked).catch(() => undefined);
  }, [shownClick]);
  return (clickedId) => setClick({ channelId: clickedId });
}

/** Marks a conversation, or one thread in it, read once its newest message is on screen. */
export function useConversationReading(options: {
  readonly channelId: string;
  readonly threadParentId?: string | undefined;
  readonly newestMessageId: string;
  /** When the oldest message was written that is shown. */
  readonly shownFromMs: number | undefined;
  readonly isNewestVisible: boolean;
}): void {
  const { channelId, threadParentId, newestMessageId, shownFromMs, isNewestVisible } = options;
  const isFocused = useWindowFocus();
  useEffect(() => {
    if (!isFocused || !isNewestVisible || newestMessageId.length === 0) return;
    const marked =
      threadParentId === undefined
        ? callDaemonRpc("chat.markRead", { channelId, shownFromMs })
        : callDaemonRpc("chat.markThreadRead", { channelId, parentId: threadParentId });
    void marked.catch(() => undefined);
  }, [channelId, threadParentId, newestMessageId, shownFromMs, isNewestVisible, isFocused]);
}
