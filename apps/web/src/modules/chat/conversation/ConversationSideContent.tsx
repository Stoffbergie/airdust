import type { ChannelDetailsView } from "../../../workspace/workspaceTypes.ts";
import { ChatDetailsInspector } from "../details/ChatDetailsInspector.tsx";
import type { LookedAtDetail } from "../finder/chatSpotlight.ts";
import type { ChatHeading } from "../list/chatHeading.ts";
import type { ChatMessageActions } from "../messages/ChatMessageList.tsx";
import { ChatGroupPane } from "../people/ChatGroupPane.tsx";
import type { OwnLook, PickedPerson } from "../people/chatPersonContext.ts";
import { ChatPersonPane } from "../people/ChatPersonPane.tsx";
import { PersonOverview } from "../people/PersonOverview.tsx";
import type { MentionedGroup } from "../people/useChatGroup.ts";
import { ChatThreadDrawer } from "./ChatThreadDrawer.tsx";
import type { ConversationPaneProps } from "./ConversationPane.tsx";
import { isOneToOneChat, useDmPartner } from "./useDmPartner.ts";

interface SidePane {
  readonly openThread:
    | Pick<Parameters<typeof ChatThreadDrawer>[0], "parentId" | "parentMessage" | "replies">
    | undefined;
  readonly group: MentionedGroup | null;
  readonly person: PickedPerson | null;
  readonly details: ChannelDetailsView | null;
  readonly isCovered: boolean;
  readonly close: () => void;
}

/** Follows the other person of a chat while the details are open. */
function DmPartnerOverview(props: {
  readonly conversation: ConversationPaneProps["conversation"];
  readonly heading: ChatHeading;
  readonly revision: number;
}) {
  const { conversation, heading, revision } = props;
  const person = useDmPartner(conversation, heading, revision);
  const { name, face } = heading;
  const fallback = {
    name,
    initials: face?.initials,
    tint: face?.tint,
    avatarUrl: face?.avatarUrl,
  };
  return (
    <PersonOverview
      fallback={fallback}
      person={person}
      isUnsaved={heading.isUnsavedPerson === true}
    />
  );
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
        messages={conversation.messages}
        messageBoxRef={messageBoxRef}
        onShowMessage={conversation.showMessage}
        onLookAt={props.onLookAt}
        onClose={pane.close}
      />
    );
  }
  if (pane.person !== null) {
    return (
      <ChatPersonPane
        key={pane.person.personId}
        picked={pane.person}
        messages={conversation.messages}
        messageBoxRef={messageBoxRef}
        onShowMessage={conversation.showMessage}
        onLookAt={props.onLookAt}
        onClose={pane.close}
      />
    );
  }
  if (pane.details !== null) {
    const isOneToOne = isOneToOneChat(heading, pane.details);
    return (
      <ChatDetailsInspector
        key={channelId}
        details={pane.details}
        isOneToOne={isOneToOne}
        messages={conversation.messages}
        overview={
          isOneToOne && heading !== undefined ? (
            <DmPartnerOverview
              conversation={conversation}
              heading={heading}
              revision={view.revision}
            />
          ) : undefined
        }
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
      isOpened={conversation.isThreadOpened}
      focusCount={conversation.isThreadPicked ? view.clickCount + 1 : view.clickCount}
      focusedMessage={conversation.focusedMessage}
      revision={view.revision}
      actions={actions}
      messageBoxRef={messageBoxRef}
      onSendReply={view.onSendChatMessage}
      onClose={() => conversation.selectThread(null)}
    />
  );
}
