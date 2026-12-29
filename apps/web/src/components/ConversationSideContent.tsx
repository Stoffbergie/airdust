import type { OwnLook } from "../lib/chatPersonContext.ts";
import type { LookedAtDetail } from "../lib/chatSpotlight.ts";
import type { MentionedGroup } from "../lib/useChatGroup.ts";
import type { ChannelDetailsView } from "../lib/workspaceTypes.ts";
import { ChatDetailsInspector } from "./ChatDetailsInspector.tsx";
import { ChatGroupPane } from "./ChatGroupPane.tsx";
import type { ChatMessageActions } from "./ChatMessageList.tsx";
import { ChatThreadDrawer } from "./ChatThreadDrawer.tsx";
import type { ConversationPaneProps } from "./ConversationPane.tsx";

interface SidePane {
  readonly openThread:
    | Pick<Parameters<typeof ChatThreadDrawer>[0], "parentId" | "parentMessage" | "replies">
    | undefined;
  readonly group: MentionedGroup | null;
  readonly details: ChannelDetailsView | null;
  readonly isCovered: boolean;
  readonly close: () => void;
}

/** What stands beside a conversation: its thread, its details or a group it mentions. */
export function ConversationSideContent(props: {
  readonly view: ConversationPaneProps;
  readonly channelId: string;
  readonly pane: SidePane;
  readonly actions: ChatMessageActions;
  readonly self: OwnLook;
  readonly onLookAt: (detail: LookedAtDetail) => void;
}) {
  const { view, channelId, pane, actions } = props;
  const { conversation, heading, messageBoxRef } = view;
  if (pane.group !== null) {
    return (
      <ChatGroupPane
        key={`${pane.group.messageId} ${pane.group.handle}`}
        group={pane.group}
        messageBoxRef={messageBoxRef}
        onOpenChat={view.onOpenChat}
        onLookAt={props.onLookAt}
        onClose={pane.close}
      />
    );
  }
  if (pane.details !== null) {
    return (
      <ChatDetailsInspector
        key={channelId}
        details={pane.details}
        isOneToOne={heading?.isDirectMessage === true && heading.face?.isGroup !== true}
        revision={view.revision}
        messageBoxRef={messageBoxRef}
        onOpenChat={view.onOpenChat}
        onShowMessage={conversation.showMessage}
        onLookAt={props.onLookAt}
        onClose={pane.close}
      />
    );
  }
  if (pane.openThread === undefined) return null;
  return (
    <ChatThreadDrawer
      key={pane.openThread.parentId}
      channelId={channelId}
      accountId={heading?.accountId}
      {...pane.openThread}
      self={props.self}
      askedAtMs={conversation.threadAskedAtMs}
      allowSend={view.allowSend}
      isThreadedByQuotes={heading?.isDirectMessage === true && heading.source !== "slack"}
      onEnableSend={view.onEnableSend}
      loading={conversation.loading}
      isOpened={conversation.isOpened}
      focusCount={conversation.isThreadPicked ? view.clickCount + 1 : view.clickCount}
      focusedMessage={conversation.focusedMessage}
      notice={pane.isCovered ? view.notice : undefined}
      revision={view.revision}
      actions={actions}
      messageBoxRef={messageBoxRef}
      onSendReply={view.onSendChatMessage}
      onClose={() => conversation.selectThread(null)}
    />
  );
}
