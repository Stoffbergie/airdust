import { useRef, useState, type ReactNode } from "react";

import { useConversationReading } from "../lib/useConversationReading.ts";
import { useTimelineScroll } from "../lib/useTimelineScroll.ts";
import type { ChatEntry, FocusedChatMessage } from "../lib/workspaceTypes.ts";

interface ChatScrollAreaProps {
  readonly channelId: string;
  readonly threadParentId?: string | undefined;
  readonly messages: ReadonlyArray<ChatEntry>;
  readonly className: string;
  /** False while the conversation is only previewed; it stays unread until it was opened. */
  readonly isOpened?: boolean | undefined;
  readonly hasOlderMessages?: boolean | undefined;
  readonly onLoadOlder?: (() => Promise<void>) | undefined;
  readonly openedMessage?: FocusedChatMessage | null | undefined;
  readonly children: ReactNode;
}

/** Scrolls a conversation: newest message first, earlier ones as the reader nears the top. */
export function ChatScrollArea({
  channelId,
  threadParentId,
  messages,
  className,
  isOpened = true,
  hasOlderMessages = false,
  onLoadOlder,
  openedMessage = null,
  children,
}: ChatScrollAreaProps) {
  const newestMessageId = messages.at(-1)?.id ?? "";
  const isLoadingRef = useRef(false);
  const [seenMessageId, setSeenMessageId] = useState(newestMessageId);
  const [wasOpened, setWasOpened] = useState(isOpened);
  if (isOpened && !wasOpened) setWasOpened(true);
  const loadOlder = () => {
    if (!hasOlderMessages || isLoadingRef.current) return;
    isLoadingRef.current = true;
    void onLoadOlder?.().finally(() => {
      isLoadingRef.current = false;
    });
  };
  const scroll = useTimelineScroll({
    oldestMessageId: messages[0]?.id ?? "",
    newestMessageId,
    openedMessage,
    isNewestSending: messages.at(-1)?.delivery?.state === "sending",
    onNearStart: loadOlder,
  });
  useConversationReading({
    channelId,
    threadParentId,
    newestMessageId,
    isNewestVisible: wasOpened && scroll.isNewestVisible,
  });
  if (scroll.isNewestVisible && seenMessageId !== newestMessageId) {
    setSeenMessageId(newestMessageId);
  }

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={scroll.viewportRef}
        onScroll={scroll.onScroll}
        className="flex-1 overflow-y-auto [overflow-anchor:none]"
      >
        <div ref={scroll.contentRef} className={className}>
          {hasOlderMessages && (
            <button
              type="button"
              onClick={loadOlder}
              className="cursor-pointer self-center py-2 text-[12px] font-medium text-ink-muted hover:text-ink"
            >
              Show earlier messages
            </button>
          )}
          {children}
        </div>
      </div>
      {!scroll.isNewestVisible && seenMessageId !== newestMessageId && (
        <button
          type="button"
          onClick={scroll.showNewest}
          className="airdust-press absolute bottom-3 left-1/2 -translate-x-1/2 cursor-pointer rounded-full border border-hairline-strong bg-[var(--sheet-canvas)] px-3 py-1 text-[12px] font-medium text-ink"
        >
          New messages
        </button>
      )}
    </div>
  );
}
