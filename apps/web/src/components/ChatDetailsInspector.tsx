import { AlignLeft, Bell, Image, Paperclip, UsersRound } from "lucide-react";
import { type ReactNode, type RefObject, useEffect, useRef, useState } from "react";

import type { LookedAtDetail } from "../lib/chatSpotlight.ts";
import { toFileUrl } from "../lib/messageFiles.ts";
import { useChatMembers } from "../lib/useChatMembers.ts";
import type { ChannelDetailsView, FocusedChatMessage } from "../lib/workspaceTypes.ts";
import { ChatMemberFinder } from "./ChatMemberFinder.tsx";
import { ChatNotifyChoice } from "./ChatNotifyChoice.tsx";
import { ChatSidePane } from "./ChatSidePane.tsx";
import { FieldRow } from "./ui/field-row.tsx";
import { FileName } from "./ui/file-name.tsx";
import { FileTypeIcon } from "./ui/file-type-icon.tsx";

const ICON = { size: 18, strokeWidth: 1.6 };

interface ChatDetailsInspectorProps {
  readonly details: ChannelDetailsView;
  /** With one other person or a few. */
  readonly isOneToOne: boolean;
  /** Who a chat with one other person is with. */
  readonly overview?: ReactNode;
  readonly revision: number;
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
    <FieldRow icon={<Image {...ICON} />}>
      {props.photos.map(({ id, name, messageId, parentId = null }) => (
        <button
          key={id}
          type="button"
          aria-label={`Show photo ${name}`}
          onClick={() => props.onShowMessage({ messageId, threadParentId: parentId })}
          className="group/photo inline-flex size-16 cursor-pointer items-center justify-center overflow-hidden rounded-[10px] bg-soft text-ink-muted"
        >
          {notShownIds.has(id) ? (
            <Image {...ICON} aria-hidden="true" />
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
    </FieldRow>
  );
}

/** A shared file. It goes to the message the file came with, where it can be opened and saved. */
function SharedFile(props: {
  readonly file: ChannelDetailsView["sharedFiles"][number];
  readonly onShowMessage: ChatDetailsInspectorProps["onShowMessage"];
}) {
  const { name, sizeLabel, messageId, parentId = null } = props.file;
  return (
    <button
      type="button"
      onClick={() => props.onShowMessage({ messageId, threadParentId: parentId })}
      className="inline-flex h-9 max-w-full cursor-pointer items-center gap-2 rounded-[10px] bg-soft pr-3 pl-2.5 text-[14px] text-ink hover:bg-soft-strong"
    >
      <FileTypeIcon name={name} />
      <FileName name={name} className="font-semibold" />
      <span className="shrink-0 text-[13px] text-ink-muted tabular-nums">{sizeLabel}</span>
    </button>
  );
}

function MembersRow(
  props: ChatDetailsInspectorProps & {
    readonly paneRef: RefObject<HTMLElement | null>;
    readonly onPersonLookedAt: (personId: string | undefined) => void;
  },
) {
  const { details } = props;
  const { members, total, isAwaited } = useChatMembers(details.channelId, props.revision);
  const hasNamedMembers = members !== undefined && members.length > 0;
  const people = hasNamedMembers ? members : details.recentWriters;
  const reportedTotal = Math.max(total, details.memberCount);
  const memberTotal = Math.max(people.length, reportedTotal);
  const isBetweenTwo = props.isOneToOne && memberTotal <= 2;
  if (isAwaited || isBetweenTwo || (people.length === 0 && total === 0)) return null;
  return (
    <FieldRow icon={<UsersRound {...ICON} />}>
      <ChatMemberFinder
        people={people}
        isEveryone={hasNamedMembers || (people.length === 0 && total > 0)}
        total={hasNamedMembers || people.length === 0 ? total : reportedTotal}
        paneRef={props.paneRef}
        onOpenChat={props.onOpenChat}
        onLookedAt={props.onPersonLookedAt}
      />
    </FieldRow>
  );
}

/** What a conversation is for, what of it comes into the inbox, its files and who is in it. */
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
        <div data-pane-content className="flex flex-col gap-6 px-6 pt-[22px] pb-6">
          {props.overview}
          {details.topic.length > 0 && (
            <FieldRow icon={<AlignLeft {...ICON} />}>
              <p className="min-w-0 py-2 pl-1 text-[14px] leading-5 [overflow-wrap:anywhere] text-ink">
                {details.topic}
              </p>
            </FieldRow>
          )}
          <FieldRow icon={<Bell {...ICON} />}>
            <ChatNotifyChoice
              channelId={details.channelId}
              notify={details.notify}
              onLookedAt={(isLookedAt) => {
                notifyLookedAtRef.current = isLookedAt;
                syncLookedAt();
              }}
            />
          </FieldRow>
          <SharedPhotos photos={details.sharedPhotos} onShowMessage={props.onShowMessage} />
          {details.sharedFiles.length > 0 && (
            <FieldRow icon={<Paperclip {...ICON} />}>
              {details.sharedFiles.map((file) => (
                <SharedFile key={file.id} file={file} onShowMessage={props.onShowMessage} />
              ))}
            </FieldRow>
          )}
          <MembersRow
            {...props}
            paneRef={paneRef}
            onPersonLookedAt={(personId) => {
              personLookedAtRef.current = personId;
              syncLookedAt();
            }}
          />
        </div>
      </div>
    </ChatSidePane>
  );
}
