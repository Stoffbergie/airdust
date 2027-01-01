import type { ReactNode } from "react";

import { CHAT_COLUMN, CHAT_TEXT_EDGE } from "../lib/chatColumn.ts";
import type { OwnLook } from "../lib/chatPersonContext.ts";
import { useWithDeletions } from "../lib/messageDeletions.ts";
import { useAskSeen } from "../lib/useAskSeen.ts";
import type { ChatLoading } from "../lib/useChatLoader.ts";
import { useFirstUnread } from "../lib/useFirstUnread.ts";
import { useLitCount } from "../lib/useLitCount.ts";
import { useNewestFirst } from "../lib/useNewestFirst.ts";
import { useOlderFiles } from "../lib/useOlderFiles.ts";
import { useWithSending } from "../lib/useWithSending.ts";
import type { ChatEntry, FocusedChatMessage } from "../lib/workspaceTypes.ts";
import { ChatLoadFailure } from "./ChatLoadFailure.tsx";
import { type ChatMessageActions, ChatMessageList } from "./ChatMessageList.tsx";
import { ChatScrollArea } from "./ChatScrollArea.tsx";

interface ChatMessagesTimelineProps {
  readonly channelId: string;
  /** Each number is a visit of its own, which starts at the newest message. */
  readonly visitCount?: number | undefined;
  readonly revision: number;
  /** False until the conversation was read from the store once. */
  readonly isLoaded: boolean;
  readonly loading: ChatLoading;
  readonly isOpened: boolean;
  readonly isCovered: boolean;
  readonly messages: ReadonlyArray<ChatEntry>;
  readonly self: OwnLook;
  readonly askedAtMs: number;
  readonly readUpToMs: number | undefined;
  readonly lastLooked: string | undefined;
  readonly hasOlderMessages: boolean;
  readonly onLoadOlder: () => Promise<void>;
  readonly focusedMessage: FocusedChatMessage | null;
  readonly actions: ChatMessageActions;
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

/** Says that the messages are on their way once that takes a moment, or that they could not be read. */
function UnloadedTimeline({ loading }: Pick<ChatMessagesTimelineProps, "loading">) {
  const note = loading.hasFailed ? (
    <ChatLoadFailure what="messages" loading={loading} />
  ) : (
    <span className="airdust-late">Loading messages…</span>
  );
  return <TimelineNote text={note} />;
}

const NO_MESSAGES: ReadonlyArray<ChatEntry> = [];

/** What was just written for a conversation that is still being read, such as a new one. */
function SendingMessages({ channelId, self, askedAtMs, actions }: ChatMessagesTimelineProps) {
  const messages = useWithSending(NO_MESSAGES, { channelId, self, askedAtMs });
  if (messages.length === 0) return null;
  return (
    <div className={`pb-[9px] ${CHAT_COLUMN}`}>
      <ChatMessageList messages={messages} focusedMessage={null} litCount={0} actions={actions} />
    </div>
  );
}

/** One visit to a conversation. The line above the unread messages stays put until it ends. */
function VisitedTimeline(props: ChatMessagesTimelineProps) {
  const { channelId, self, askedAtMs, focusedMessage } = props;
  const withSending = useWithSending(props.messages, { channelId, self, askedAtMs });
  const messages = useWithDeletions(withSending, askedAtMs);
  const unreadStart = useFirstUnread(props);
  useAskSeen(channelId, props.isCovered ? [] : messages);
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

/** The messages of the open conversation, or why there are none yet. */
export function ChatMessagesTimeline(props: ChatMessagesTimelineProps) {
  if (!props.isLoaded) {
    return (
      <>
        <UnloadedTimeline key={props.loading.visitId} loading={props.loading} />
        <SendingMessages {...props} />
      </>
    );
  }
  return <VisitedTimeline key={`${props.channelId} ${String(props.visitCount ?? 0)}`} {...props} />;
}
