import { MessageSquare } from "lucide-react";
import { type ReactNode, useState } from "react";

import { CHAT_COLUMN, CHAT_TEXT_EDGE } from "../lib/chatColumn.ts";
import type { ChatLoading } from "../lib/useChatLoader.ts";
import { useFirstUnread } from "../lib/useFirstUnread.ts";
import { useLitCount } from "../lib/useLitCount.ts";
import { useNewestFirst } from "../lib/useNewestFirst.ts";
import { useOlderFiles } from "../lib/useOlderFiles.ts";
import type { ChatEntry, FocusedChatMessage } from "../lib/workspaceTypes.ts";
import { type ChatMessageActions, ChatMessageList } from "./ChatMessageList.tsx";
import { ChatScrollArea } from "./ChatScrollArea.tsx";
import { ActionButton } from "./ui/action-button.tsx";
import { EmptyState } from "./ui/empty-state.tsx";

interface ChatMessagesTimelineProps {
  readonly channelId: string;
  readonly revision: number;
  /** False until the conversation was read from the store once. */
  readonly isLoaded: boolean;
  readonly loading: ChatLoading;
  readonly isOpened: boolean;
  readonly isCovered: boolean;
  readonly messages: ReadonlyArray<ChatEntry>;
  readonly readUpToMs: number | undefined;
  readonly lastLooked: string | undefined;
  readonly hasConversations: boolean;
  readonly hasOlderMessages: boolean;
  readonly onLoadOlder: () => Promise<void>;
  readonly focusedMessage: FocusedChatMessage | null;
  readonly actions: ChatMessageActions;
  readonly onOpenSources?: (() => void) | undefined;
}

function TimelineNote({ text }: { readonly text: ReactNode }) {
  return (
    <div className="flex-1">
      <div className={`pt-6 ${CHAT_COLUMN}`}>
        <p className={`text-[14px] text-ink-muted ${CHAT_TEXT_EDGE}`}>{text}</p>
      </div>
    </div>
  );
}

function NotConnected({ onOpenSources }: Pick<ChatMessagesTimelineProps, "onOpenSources">) {
  return (
    <div className="flex flex-1 items-center justify-center">
      <EmptyState
        icon={<MessageSquare size={20} strokeWidth={1.75} />}
        title="No chat channels connected"
        description="Connect Microsoft Teams or Slack to read and reply to channels here."
        actions={
          onOpenSources !== undefined ? (
            <ActionButton tone="primary" size="md" onClick={onOpenSources}>
              Connect Teams or Slack
            </ActionButton>
          ) : undefined
        }
      />
    </div>
  );
}

/** Says that the messages are on their way once that takes a moment, or that they could not be read. */
function UnloadedTimeline({ loading }: Pick<ChatMessagesTimelineProps, "loading">) {
  const { hasFailed, isTrying, tryAgain } = loading;
  const [hasPressed, setHasPressed] = useState(false);
  if (hasPressed && !isTrying) setHasPressed(false);
  const retry = () => {
    setHasPressed(true);
    if (!isTrying || hasPressed) tryAgain();
  };
  if (!hasFailed) {
    return <TimelineNote text={<span className="airdust-late">Loading messages…</span>} />;
  }
  return (
    <TimelineNote
      text={
        <>
          These messages could not be opened.{" "}
          <button
            type="button"
            onClick={retry}
            className="cursor-pointer font-semibold text-ink hover:underline"
          >
            {hasPressed ? "Trying again…" : "Try again"}
          </button>
        </>
      }
    />
  );
}

/** One visit to a conversation. The line above the unread messages stays put until it ends. */
function VisitedTimeline(props: ChatMessagesTimelineProps) {
  const { messages, focusedMessage } = props;
  const unreadStart = useFirstUnread(props);
  useOlderFiles(props.channelId, messages, props.revision);
  const litCount = useLitCount(focusedMessage);
  const { drawnFrom, drawAll } = useNewestFirst(messages, focusedMessage);
  if (messages.length === 0) return <TimelineNote text="No messages yet." />;
  return (
    <ChatScrollArea
      channelId={props.channelId}
      isOpened={props.isOpened}
      isCovered={props.isCovered}
      messages={messages}
      hasOlderMessages={drawnFrom === 0 && props.hasOlderMessages}
      onLoadOlder={props.onLoadOlder}
      drawnFrom={drawnFrom}
      onUnfilled={drawnFrom > 0 ? drawAll : undefined}
      openedMessage={focusedMessage}
    >
      <ChatMessageList
        messages={messages}
        drawnFrom={drawnFrom}
        unreadStart={unreadStart}
        focusedMessage={focusedMessage}
        litCount={litCount}
        actions={props.actions}
      />
    </ChatScrollArea>
  );
}

/** The messages of the picked conversation, or why there are none. */
export function ChatMessagesTimeline(props: ChatMessagesTimelineProps) {
  if (props.channelId.length === 0) {
    return props.hasConversations ? (
      <TimelineNote text="Pick a conversation." />
    ) : (
      <NotConnected onOpenSources={props.onOpenSources} />
    );
  }
  if (!props.isLoaded) {
    return <UnloadedTimeline key={props.loading.visitId} loading={props.loading} />;
  }
  return <VisitedTimeline key={props.channelId} {...props} />;
}
