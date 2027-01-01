import { type ReactNode, type RefObject, useEffect, useRef, useState } from "react";

import type {
  ChannelDetailsView,
  ChatEntry,
  FocusedChatMessage,
} from "../../../workspace/workspaceTypes.ts";
import { KeptTone } from "../../writing/KeptTone.tsx";
import { ChatSidePane } from "../conversation/ChatSidePane.tsx";
import { ChatMemberFinder, SHORT_LIST_LENGTH } from "../finder/ChatMemberFinder.tsx";
import type { LookedAtDetail } from "../finder/chatSpotlight.ts";
import { useChatMembers } from "../people/useChatMembers.ts";
import { ChatNotifyChoice } from "./ChatNotifyChoice.tsx";
import { ChatTopic } from "./ChatTopic.tsx";
import { DetailsSection } from "./DetailsSection.tsx";
import { SharedFiles } from "./SharedFiles.tsx";
import { SharedLinks } from "./SharedLinks.tsx";
import { SharedPhotos } from "./SharedPhotos.tsx";
import { ShowAllButton } from "./ShowAllButton.tsx";

interface ChatDetailsInspectorProps {
  readonly details: ChannelDetailsView;
  /** With one other person or a few. */
  readonly isOneToOne: boolean;
  readonly isChannel: boolean;
  /** Who a chat with one other person is with. */
  readonly overview?: ReactNode;
  readonly revision: number;
  /** Those that are shown. New ones can bring new links. */
  readonly messages: ReadonlyArray<ChatEntry>;
  readonly messageBoxRef: RefObject<HTMLDivElement | null>;
  readonly onOpenChat: (chatId: string) => void;
  readonly onShowMessage: (message: FocusedChatMessage) => void;
  readonly onLookAt: (detail: LookedAtDetail) => void;
  readonly onClose: () => void;
}

/** Everyone in a conversation, or those who wrote there while nobody says who is in it. */
function listShownPeople(
  { recentWriters, memberCount }: ChannelDetailsView,
  { members = [], total }: ReturnType<typeof useChatMembers>,
) {
  if (members.length > 0 || (recentWriters.length === 0 && total > 0)) {
    const count = Math.max(members.length, total);
    return { people: members, isEveryone: true, count, total };
  }
  return {
    people: recentWriters,
    isEveryone: false,
    count: recentWriters.length,
    total: Math.max(total, memberCount),
  };
}

/** Who is in the conversation: the first few, or everyone with a field to find someone. */
function People(
  props: ChatDetailsInspectorProps & {
    readonly paneRef: RefObject<HTMLElement | null>;
    readonly onPersonLookedAt: (personId: string | undefined) => void;
  },
) {
  const { details } = props;
  const [isOpen, setIsOpen] = useState(false);
  const known = useChatMembers(details.channelId, props.revision);
  const { people, isEveryone, count, total } = listShownPeople(details, known);
  const isBetweenTwo = props.isOneToOne && Math.max(count, total) <= 2;
  if (known.isAwaited || isBetweenTwo || count === 0) return null;
  return (
    <DetailsSection
      title={isEveryone ? "People" : "Wrote here lately"}
      action={
        people.length > SHORT_LIST_LENGTH && (
          <ShowAllButton
            label={`All ${String(people.length)}`}
            what="people"
            isOpen={isOpen}
            onToggle={() => {
              props.onPersonLookedAt(undefined);
              setIsOpen(!isOpen);
            }}
          />
        )
      }
    >
      <ChatMemberFinder
        key={isOpen ? "all" : "first few"}
        people={people}
        isShort={!isOpen}
        isEveryone={isEveryone}
        total={total}
        paneRef={props.paneRef}
        onOpenChat={props.onOpenChat}
        onLookedAt={props.onPersonLookedAt}
      />
    </DetailsSection>
  );
}

/** Who or what a conversation is with, what was sent in it, and what comes into the inbox. */
export function ChatDetailsInspector(props: ChatDetailsInspectorProps) {
  const { details, onLookAt } = props;
  const paneRef = useRef<HTMLDivElement>(null);
  const notifyLookedAtRef = useRef(false);
  const personLookedAtRef = useRef<string | undefined>(undefined);
  const syncLookedAt = () => {
    if (personLookedAtRef.current !== undefined) {
      onLookAt({ personId: personLookedAtRef.current });
    } else if (notifyLookedAtRef.current) {
      onLookAt("notify");
    } else {
      onLookAt(null);
    }
  };
  useEffect(() => () => onLookAt(null), [onLookAt]);
  return (
    <ChatSidePane
      title="Details"
      closeLabel="Close details"
      messageBoxRef={props.messageBoxRef}
      onClose={props.onClose}
    >
      <div ref={paneRef} className="relative flex-1 overflow-y-auto">
        <div data-pane-content className="flex flex-col gap-7 px-6 pt-[22px] pb-6">
          {props.overview}
          <ChatTopic blocks={details.topic} onOpenChat={props.onOpenChat} />
          <People
            {...props}
            paneRef={paneRef}
            onPersonLookedAt={(personId) => {
              personLookedAtRef.current = personId;
              syncLookedAt();
            }}
          />
          <KeptTone receivers={[details.channelId]} revision={props.revision} />
          <SharedLinks channelId={details.channelId} messages={props.messages} />
          <SharedPhotos
            channelId={details.channelId}
            revision={props.revision}
            photos={details.sharedPhotos}
            onShowMessage={props.onShowMessage}
          />
          <SharedFiles files={details.sharedFiles} onShowMessage={props.onShowMessage} />
          <ChatNotifyChoice
            channelId={details.channelId}
            notify={details.notify}
            isOneToOne={props.isOneToOne}
            isChannel={props.isChannel}
            onLookedAt={(isLookedAt) => {
              notifyLookedAtRef.current = isLookedAt;
              syncLookedAt();
            }}
          />
        </div>
      </div>
    </ChatSidePane>
  );
}
