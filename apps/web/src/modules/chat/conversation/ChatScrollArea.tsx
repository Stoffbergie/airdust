import { useRef, useState, type ReactNode } from "react";

import type { ChatEntry, FocusedChatMessage } from "../../../workspace/workspaceTypes.ts";
import { MessageBarsContext, useLaterMessageBars } from "../messages/messageBars.ts";
import { isLoadedMessage, toMessageKey } from "../messages/sendingMessages.ts";
import { CHAT_COLUMN, CHAT_TEXT_EDGE } from "./chatColumn.ts";
import { useConversationReading } from "./useConversationReading.ts";
import { useUnfilled } from "./useNewestFirst.ts";
import { useTimelineScroll } from "./useTimelineScroll.ts";

interface ChatScrollAreaProps {
  readonly channelId: string;
  readonly threadParentId?: string | undefined;
  readonly messages: ReadonlyArray<ChatEntry>;
  /**
   * False while the conversation is only previewed; it stays unread until it was opened. Also once
   * it was marked unread again.
   */
  readonly isOpened?: boolean | undefined;
  /** True while a pane lies over it. What comes in then has not been read. */
  readonly isCovered?: boolean | undefined;
  /** True once an opened thread confirmed it currently has no replies yet. */
  readonly isLoadedEmpty?: boolean | undefined;
  readonly hasOlderMessages?: boolean | undefined;
  readonly onLoadOlder?: (() => Promise<void>) | undefined;
  readonly openedMessage?: FocusedChatMessage | null | undefined;
  /** The place of the oldest message that is drawn. */
  readonly drawnFrom?: number | undefined;
  /** Called before anything is shown when the messages leave room at the end. */
  readonly onUnfilled?: (() => void) | undefined;
  readonly children: ReactNode;
}

const toKey = (message: ChatEntry | undefined) =>
  message === undefined ? "" : toMessageKey(message);

/** Changes with a new message, and with a reaction on one of the person's own. */
function describeNews(messages: ReadonlyArray<ChatEntry>): string {
  const newest = messages.findLast(isLoadedMessage);
  if (newest === undefined) return "";
  const reactions = messages
    .filter(({ isSelf }) => isSelf)
    .flatMap(({ id, reactions }) =>
      reactions.map(({ emoji, count }) => `${id} ${emoji} ${String(count)}`),
    );
  return [toKey(newest), ...reactions].join(" ");
}

/** Scrolls a conversation: newest message first, earlier ones as the reader nears the top. */
export function ChatScrollArea({
  channelId,
  threadParentId,
  messages,
  isOpened = true,
  isCovered = false,
  isLoadedEmpty = false,
  hasOlderMessages = false,
  onLoadOlder,
  openedMessage = null,
  drawnFrom = 0,
  onUnfilled,
  children,
}: ChatScrollAreaProps) {
  const newestMessage = messages.at(-1);
  const newestMessageId = toKey(newestMessage);
  const isLoadingRef = useRef(false);
  const [seenMessageId, setSeenMessageId] = useState(newestMessageId);
  const [wasEmpty, setWasEmpty] = useState(false);
  const hasBars = useLaterMessageBars();
  if (isLoadedEmpty && newestMessageId.length === 0 && !wasEmpty) {
    setWasEmpty(true);
  }
  const loadOlder = () => {
    if (!hasOlderMessages || isLoadingRef.current) return;
    isLoadingRef.current = true;
    void onLoadOlder?.().finally(() => {
      isLoadingRef.current = false;
    });
  };
  const scroll = useTimelineScroll({
    oldestMessageId: messages[drawnFrom]?.id ?? "",
    newestMessageId,
    openedMessage,
    isNewestSending: newestMessage?.delivery?.state === "sending",
    onNearStart: loadOlder,
  });
  useUnfilled(scroll.viewportRef, onUnfilled);
  useConversationReading({
    channelId,
    threadParentId,
    newsKey: describeNews(messages),
    shownFromMs: messages.find(isLoadedMessage)?.createdAt,
    isNewestVisible: isOpened && !isCovered && scroll.isNewestVisible,
  });
  const hasSeenAll = scroll.isNewestVisible || (seenMessageId.length === 0 && !wasEmpty);
  if (hasSeenAll && seenMessageId !== newestMessageId) {
    setSeenMessageId(newestMessageId);
  }

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={scroll.viewportRef}
        onScroll={scroll.onScroll}
        className="flex-1 overflow-y-auto [overflow-anchor:none]"
      >
        <div ref={scroll.contentRef} className={`flow-root pt-[13px] pb-[9px] ${CHAT_COLUMN}`}>
          {hasOlderMessages && (
            <button
              type="button"
              onClick={loadOlder}
              className={`mt-[11px] block cursor-pointer text-[12.5px] font-medium text-ink-muted hover:text-ink ${CHAT_TEXT_EDGE}`}
            >
              Show earlier messages
            </button>
          )}
          <MessageBarsContext value={hasBars}>{children}</MessageBarsContext>
        </div>
      </div>
      {!scroll.isNewestVisible && seenMessageId !== newestMessageId && (
        <button
          type="button"
          onClick={scroll.showNewest}
          className="airdust-press airdust-raised absolute bottom-3 left-1/2 -translate-x-1/2 cursor-pointer rounded-[8px] px-3 py-1.5 text-[12.5px] font-medium shadow-[var(--shadow-small)]"
        >
          New messages
        </button>
      )}
    </div>
  );
}
