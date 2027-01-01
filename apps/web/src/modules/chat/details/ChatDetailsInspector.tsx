import { type ReactNode, type RefObject, useEffect, useRef, useState } from "react";

import { Icon } from "../../../ui/icons/icon.tsx";
import type {
  ChannelDetailsView,
  ChatEntry,
  FocusedChatMessage,
} from "../../../workspace/workspaceTypes.ts";
import { KeptTone } from "../../writing/KeptTone.tsx";
import { ChatSidePane } from "../conversation/ChatSidePane.tsx";
import { ChatMemberFinder, SHORT_LIST_LENGTH } from "../finder/ChatMemberFinder.tsx";
import type { LookedAtDetail } from "../finder/chatSpotlight.ts";
import { toFileUrl } from "../messages/messageFiles.ts";
import { useChatMembers } from "../people/useChatMembers.ts";
import { ChatNotifyChoice } from "./ChatNotifyChoice.tsx";
import { DetailsSection } from "./DetailsSection.tsx";
import { SharedFiles } from "./SharedFiles.tsx";
import { SharedLinks } from "./SharedLinks.tsx";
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

/** The latest photos. One goes to the message it came with, where it can be seen large. */
function SharedPhotos(props: {
  readonly photos: ChannelDetailsView["sharedPhotos"];
  readonly onShowMessage: ChatDetailsInspectorProps["onShowMessage"];
}) {
  const [notShownIds, setNotShownIds] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    const retry = () => setNotShownIds((ids) => (ids.size === 0 ? ids : new Set()));
    window.addEventListener("online", retry);
    return () => window.removeEventListener("online", retry);
  }, []);
  if (props.photos.length === 0) return null;
  return (
    <DetailsSection title="Photos">
      <div className="flex flex-wrap gap-2">
        {props.photos.map(({ id, name, messageId, parentId = null }) => (
          <button
            key={id}
            type="button"
            aria-label={`Show photo ${name}`}
            onClick={() => props.onShowMessage({ messageId, threadParentId: parentId })}
            className="group/photo inline-flex size-[76px] cursor-pointer items-center justify-center overflow-hidden rounded-[10px] bg-soft text-ink-muted"
          >
            {notShownIds.has(id) ? (
              <Icon name="image" size="large" />
            ) : (
              <img
                src={toFileUrl(messageId, id, "preview")}
                alt=""
                loading="lazy"
                decoding="async"
                onError={() => setNotShownIds((ids) => new Set([...ids, id]))}
                className="size-full object-cover transition-opacity duration-150 group-hover/photo:opacity-88"
              />
            )}
          </button>
        ))}
      </div>
    </DetailsSection>
  );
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
          {details.topic.length > 0 && (
            <p className="text-[14.5px] leading-[22px] [overflow-wrap:anywhere] text-ink">
              {details.topic}
            </p>
          )}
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
          <SharedPhotos photos={details.sharedPhotos} onShowMessage={props.onShowMessage} />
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
