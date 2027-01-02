import type { ChatBodyBlock } from "@airdust/contracts";

import { FileName } from "../../../ui/file-name.tsx";
import { AvatarBadge } from "../../../ui/icons/avatar-badge.tsx";
import { FileTypeIcon } from "../../../ui/icons/file-type-icon.tsx";
import type { ChatEntry } from "../../../workspace/workspaceTypes.ts";
import { ChatText } from "../../chat/messages/ChatText.tsx";
import {
  isQuotedFromElsewhere,
  readMarkerLengthBefore,
} from "../../chat/messages/chatTextParts.ts";
import { ChatPersonContext, resolveSelfPersonId } from "../../chat/people/chatPersonContext.ts";
import { FileStartRows } from "../../files/FileStartRows.tsx";
import { useKnownFileStart } from "../../files/fileStarts.ts";
import { findStartKind } from "../../files/shownFiles.ts";
import { usePeekPicture } from "../../files/usePeekPicture.ts";

const MAX_PICTURE_HEIGHT = 96;
const openNothing = () => undefined;

function readSpans({ kind, spans, quoted }: ChatBodyBlock): ChatBodyBlock["spans"] {
  if (quoted !== undefined) return [{ text: `${quoted.author}\n`, bold: true }, ...spans];
  if (kind === "code") return spans.map((span) => ({ ...span, code: true }));
  if (kind !== "table") return spans;
  return spans.map((span) => ({ ...span, text: span.text.replaceAll("\t", " · ") }));
}

function PeekFileStart(props: {
  readonly messageId: string;
  readonly fileId: string;
  readonly isTable: boolean;
}) {
  const { messageId, fileId, isTable } = props;
  const start = useKnownFileStart(messageId, fileId);
  if (start === undefined) return null;
  return (
    <div className="mt-1 overflow-hidden rounded-[8px] bg-ink/4">
      <FileStartRows start={start} isTable={isTable} size="small" />
    </div>
  );
}

function PeekFile(props: {
  readonly messageId: string;
  readonly file: ChatEntry["attachments"][number];
}) {
  const { messageId, file } = props;
  const startKind = findStartKind(file);
  return (
    <>
      <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-ink">
        <FileTypeIcon name={file.name} size={17} />
        <FileName name={file.name} />
      </div>
      {startKind !== undefined && (
        <PeekFileStart messageId={messageId} fileId={file.id} isTable={startKind === "table"} />
      )}
    </>
  );
}

function PeekAttachment(props: {
  readonly messageId: string;
  readonly file: ChatEntry["attachments"][number];
}) {
  const { messageId, file } = props;
  const isPicture = file.mimeType.startsWith("image/");
  const picture = usePeekPicture(
    isPicture || file.hasPreview === true
      ? {
          itemId: messageId,
          partId: file.id,
          isDownloaded: isPicture && file.isDownloaded,
          hasPreview: file.hasPreview,
          previewVersion: file.previewVersion,
        }
      : undefined,
  );
  if (picture === undefined) return <PeekFile messageId={messageId} file={file} />;
  return (
    <img
      src={picture.src}
      alt={file.name}
      onError={picture.onError}
      style={{ height: Math.min(file.height ?? MAX_PICTURE_HEIGHT, MAX_PICTURE_HEIGHT) }}
      className="mt-0.5 max-w-full rounded-[7px] object-cover"
    />
  );
}

/** The first file of a message, and how many more came with it. */
function PeekAttachments({ msg }: { readonly msg: ChatEntry }) {
  const [first, ...others] = msg.attachments;
  if (first === undefined) return null;
  return (
    <>
      <PeekAttachment messageId={msg.id} file={first} />
      {others.length > 0 && (
        <p className="text-[11.5px] text-ink-muted">and {others.length} more</p>
      )}
    </>
  );
}

function PeekMessage({
  msg,
  isGroupStart,
  isFound,
}: {
  readonly msg: ChatEntry;
  readonly isGroupStart: boolean;
  readonly isFound: boolean;
}) {
  const hasReply = msg.blocks.some((block) => block.kind !== "quote");
  const quoteClass = `text-ink-muted ${hasReply && !isFound ? "line-clamp-2" : ""}`;
  return (
    <div
      data-found={isFound || undefined}
      className={`flex gap-(--peek-gap) ${isGroupStart ? "mt-2 first:mt-0" : "mt-0.5"} ${isFound ? "-mx-3 rounded-[12px] bg-soft px-3 py-2.5" : ""}`}
    >
      <span className="w-[22px] shrink-0">
        {isGroupStart && (
          <AvatarBadge
            size="sm"
            initials={msg.initials}
            tint={msg.tint}
            avatarUrl={msg.avatarUrl}
          />
        )}
      </span>
      <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        {isGroupStart && (
          <p className="flex items-baseline gap-1.5">
            <span className="truncate font-semibold text-ink">
              {msg.isSelf ? "You" : msg.author}
            </span>
            {msg.app !== undefined && (
              <span className="shrink-0 text-[11.5px] text-ink-muted">{msg.app.label}</span>
            )}
            <span className="shrink-0 text-[11.5px] text-ink-muted tabular-nums">
              {msg.dayLabel === "Today" ? msg.time : `${msg.dayLabel}, ${msg.time}`}
            </span>
          </p>
        )}
        <div className={`text-ink [&_ul]:block ${isFound ? "" : "line-clamp-4"}`}>
          {msg.blocks.map((block, index) => (
            <div
              key={`${msg.id}-${String(index)}`}
              className={block.kind === "quote" ? quoteClass : undefined}
            >
              <ChatText
                spans={readSpans(block)}
                markerLength={readMarkerLengthBefore(msg.blocks, index)}
                isFromElsewhere={isQuotedFromElsewhere(block.quoted)}
                onOpenChannel={openNothing}
              />
            </div>
          ))}
        </div>
        <PeekAttachments msg={msg} />
        {msg.delivery !== undefined && msg.delivery.state !== "sending" && (
          <p className="text-[11.5px] text-ink-muted">Not sent yet</p>
        )}
      </div>
    </div>
  );
}

const CARD_LAYOUT_CLASS =
  "flex max-h-[calc(100vh-120px)] flex-col justify-end overflow-hidden text-[13px] leading-[18px] [--peek-gap:8px]";
const PANE_LAYOUT_CLASS = "pointer-events-none px-3 [--peek-gap:18px]";

/** A few messages of a chat, to look at and nothing more. */
export function InboxChatPeek(props: {
  readonly accountId: string;
  readonly messages: ReadonlyArray<ChatEntry>;
  /** What a mention of everyone in the chat says. */
  readonly ownNames: ReadonlyArray<string> | undefined;
  /** The message a search found, which stands out. */
  readonly foundId?: string | undefined;
  /** Beside the search, where it is read and scrolls, instead of on a card. */
  readonly isInPane?: boolean;
}) {
  const { accountId, messages, ownNames, foundId, isInPane = false } = props;
  return (
    <ChatPersonContext
      value={{
        channelId: "",
        accountId,
        selfPersonId: resolveSelfPersonId(accountId),
        ownNames,
        revision: 0,
        onOpenChat: openNothing,
      }}
    >
      <div inert={!isInPane} className={isInPane ? PANE_LAYOUT_CLASS : CARD_LAYOUT_CLASS}>
        {messages.map((msg, index) => (
          <PeekMessage
            key={msg.id}
            msg={msg}
            isGroupStart={index === 0 || !msg.compact}
            isFound={msg.id === foundId}
          />
        ))}
      </div>
    </ChatPersonContext>
  );
}
