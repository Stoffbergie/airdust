import type { OwnLook } from "../lib/chatPersonContext.ts";
import { useWithSending } from "../lib/useWithSending.ts";
import { ChatMessageBox } from "./ChatMessageBox.tsx";
import type { ConversationPaneProps } from "./ConversationPane.tsx";

/** The message box under a conversation, which also knows what was sent there a moment ago. */
export function ConversationMessageBox(props: {
  readonly view: ConversationPaneProps;
  readonly heading: NonNullable<ConversationPaneProps["heading"]>;
  readonly self: OwnLook;
}) {
  const { view, heading, self } = props;
  const { channelId, askedAtMs, messages } = view.conversation;
  return (
    <ChatMessageBox
      channelId={channelId}
      messages={useWithSending(messages, { channelId, self, askedAtMs })}
      isFirst={askedAtMs >= 0 && messages.every(({ delivery }) => delivery !== undefined)}
      boxRef={view.messageBoxRef}
      accountId={heading.accountId}
      label={`Message ${heading.name}`}
      allowSend={view.allowSend}
      onEnableSend={view.onEnableSend}
      onSend={view.onSendChatMessage}
    />
  );
}
