import { IconButton } from "../../../ui/controls/icon-button.tsx";
import { Icon } from "../../../ui/icons/icon.tsx";
import { ChatNotifyButton } from "../details/ChatNotifyButton.tsx";
import { ChatHeaderBar } from "./ChatHeaderBar.tsx";
import type { ConversationPaneProps } from "./ConversationPane.tsx";
import { useDmPartner } from "./useDmPartner.ts";

/** The top line of a conversation with its buttons. */
export function ConversationHeader(props: {
  readonly view: ConversationPaneProps;
  readonly hasDetails: boolean;
  readonly hasThread: boolean;
  readonly onShowDetails: () => void;
  readonly onToggleDetails: () => void;
  readonly onNotifyLookedAt: (isLookedAt: boolean) => void;
}) {
  const { hasDetails } = props;
  const { heading, triage, conversation, onOpenSearch } = props.view;
  const partner = useDmPartner(conversation, heading, props.view.revision);
  const { details } = conversation;
  return (
    <ChatHeaderBar
      heading={heading}
      page={conversation.channelId}
      partner={partner}
      onShowPerson={props.onShowDetails}
    >
      {heading !== undefined && (
        <>
          <span className="inline-flex @max-[440px]:hidden">
            <IconButton label="Search" shortcut="⌘K" onClick={onOpenSearch}>
              <Icon name="search" />
            </IconButton>
          </span>
          {details !== null && (
            <ChatNotifyButton
              channelId={details.channelId}
              notify={details.notify}
              isChannel={!heading.isDirectMessage}
              onLookedAt={props.onNotifyLookedAt}
            />
          )}
          <span className={`inline-flex ${props.hasThread ? "@max-[380px]:hidden" : ""}`}>
            <IconButton label="Details" isPressed={hasDetails} onClick={props.onToggleDetails}>
              <Icon name="info" filled={hasDetails} />
            </IconButton>
          </span>
        </>
      )}
      {triage}
    </ChatHeaderBar>
  );
}
