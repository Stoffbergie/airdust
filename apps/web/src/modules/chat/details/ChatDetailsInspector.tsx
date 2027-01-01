import { type ReactNode, type RefObject, useEffect, useRef } from "react";

import type {
  ChannelDetailsView,
  ChatEntry,
  FocusedChatMessage,
} from "../../../workspace/workspaceTypes.ts";
import { KeptTone } from "../../writing/KeptTone.tsx";
import { ChatSidePane } from "../conversation/ChatSidePane.tsx";
import { ChatMemberFinder, SHORT_LIST_LENGTH } from "../finder/ChatMemberFinder.tsx";
import type { LookedAtDetail } from "../finder/chatSpotlight.ts";
import type { PickedPerson } from "../people/chatPersonContext.ts";
import { useChatMembers } from "../people/useChatMembers.ts";
import { ChatTopic } from "./ChatTopic.tsx";
import { type ListedPeople, SHARED_TITLES, useDetailsPages } from "./DetailsPages.tsx";
import { DetailsSection } from "./DetailsSection.tsx";
import { PaneBody } from "./PaneBody.tsx";
import { FIRST_SHOWN, SharedSections } from "./SharedSections.tsx";
import { ShowAllButton } from "./ShowAllButton.tsx";
import { usePhotoPlaces } from "./usePhotoPlaces.ts";

interface ChatDetailsInspectorProps {
  readonly details: ChannelDetailsView;
  /** With one other person or a few. */
  readonly isOneToOne: boolean;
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

/** Who is in the conversation: the first few, with a page for everyone. */
function People(props: {
  readonly listed: ListedPeople;
  readonly paneRef: RefObject<HTMLElement | null>;
  readonly onShowAll: () => void;
  readonly onOpenPerson: (picked: PickedPerson) => void;
  readonly onLookAt: (detail: LookedAtDetail) => void;
}) {
  const { listed, onLookAt } = props;
  const { title, people, isEveryone, total } = listed;
  return (
    <DetailsSection
      title={title}
      action={
        people.length > SHORT_LIST_LENGTH && (
          <ShowAllButton count={people.length} what="people" onClick={props.onShowAll} />
        )
      }
    >
      <ChatMemberFinder
        people={people}
        isShort
        isEveryone={isEveryone}
        total={total}
        paneRef={props.paneRef}
        onOpenPerson={props.onOpenPerson}
        onLookedAt={(personId) => onLookAt(personId === undefined ? null : { personId })}
      />
    </DetailsSection>
  );
}

/** Lists the people, unless it is only the two of a chat or nobody is known yet. */
function useListedPeople(props: ChatDetailsInspectorProps): ListedPeople | undefined {
  const known = useChatMembers(props.details.channelId, props.revision);
  const { people, isEveryone, count, total } = listShownPeople(props.details, known);
  const isBetweenTwo = props.isOneToOne && Math.max(count, total) <= 2;
  if (known.isAwaited || isBetweenTwo || count === 0) return undefined;
  return { title: isEveryone ? "People" : "Wrote here lately", people, isEveryone, total };
}

/** Who or what a conversation is with, and what was sent in it. */
export function ChatDetailsInspector(props: ChatDetailsInspectorProps) {
  const { details, revision, messages, onShowMessage, onLookAt } = props;
  const { channelId } = details;
  const paneRef = useRef<HTMLDivElement>(null);
  const listed = useListedPeople(props);
  const { ofEveryone, openPage, openPerson, pages } = useDetailsPages({
    listed,
    messages,
    latestFiles: { photos: details.sharedPhotos, files: details.sharedFiles },
    onShowMessage,
    onLookAt,
  });
  usePhotoPlaces(channelId, ofEveryone.files?.photos ?? details.sharedPhotos, {
    revision,
    count: FIRST_SHOWN.photos,
    onFound: ofEveryone.onPlaceFound,
  });
  useEffect(() => () => onLookAt(null), [onLookAt]);
  return (
    <ChatSidePane
      title="Details"
      closeLabel="Close details"
      messageBoxRef={props.messageBoxRef}
      pages={pages}
      onClose={props.onClose}
    >
      <PaneBody paneRef={paneRef}>
        {props.overview}
        <ChatTopic blocks={details.topic} onOpenChat={props.onOpenChat} />
        {listed !== undefined && (
          <People
            listed={listed}
            paneRef={paneRef}
            onShowAll={() => openPage({ kind: "people" })}
            onOpenPerson={openPerson}
            onLookAt={onLookAt}
          />
        )}
        <KeptTone receivers={[channelId]} revision={revision} />
        <SharedSections
          titles={SHARED_TITLES}
          shared={ofEveryone}
          onShowAll={(kind) => openPage({ kind })}
          onShowMessage={onShowMessage}
        />
      </PaneBody>
    </ChatSidePane>
  );
}
