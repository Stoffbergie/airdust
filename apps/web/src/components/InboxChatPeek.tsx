import { File } from "lucide-react";

import type { ChatBodyBlock } from "@airdust/contracts";

import { ChatPersonContext, resolveSelfPersonId } from "../lib/chatPersonContext.ts";
import { readMarkerLengthBefore } from "../lib/chatTextParts.ts";
import { usePeekPicture } from "../lib/usePeekPicture.ts";
import type { ChatEntry } from "../lib/workspaceTypes.ts";
import { ChatText } from "./ChatText.tsx";
import { AvatarBadge } from "./ui/avatar-badge.tsx";
import { FileName } from "./ui/file-name.tsx";

const MAX_PICTURE_HEIGHT = 96;
const openNothing = () => undefined;

function readSpans({ kind, spans, quoted }: ChatBodyBlock): ChatBodyBlock["spans"] {
  if (quoted !== undefined) return [{ text: `${quoted.author}\n`, bold: true }, ...spans];
  if (kind === "code") return spans.map((span) => ({ ...span, code: true }));
  if (kind !== "table") return spans;
  return spans.map((span) => ({ ...span, text: span.text.replaceAll("\t", " · ") }));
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
        }
      : undefined,
  );
  if (picture === undefined) {
    return (
      <span className="flex min-w-0 items-center gap-1.5 text-ink-muted">
        <File size={13} aria-hidden="true" className="shrink-0" />
        <FileName name={file.name} />
      </span>
    );
  }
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
}: {
  readonly msg: ChatEntry;
  readonly isGroupStart: boolean;
}) {
  return (
    <div className={`flex gap-2 ${isGroupStart ? "mt-2 first:mt-0" : "mt-0.5"}`}>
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
        <div className="line-clamp-4 text-ink [&_ul]:block">
          {msg.blocks.map((block, index) => (
            <div
              key={`${msg.id}-${String(index)}`}
              className={block.kind === "quote" ? "text-ink-muted" : undefined}
            >
              <ChatText
                spans={readSpans(block)}
                markerLength={readMarkerLengthBefore(msg.blocks, index)}
                onOpenChannel={openNothing}
              />
            </div>
          ))}
        </div>
        <PeekAttachments msg={msg} />
        {msg.delivery !== undefined && (
          <p className="text-[11.5px] text-ink-muted">
            {msg.delivery.state === "uncertain" ? "May not have arrived" : "Not sent yet"}
          </p>
        )}
      </div>
    </div>
  );
}

/** The last few messages of a chat, to look at and nothing more. */
export function InboxChatPeek(props: {
  readonly accountId: string;
  readonly messages: ReadonlyArray<ChatEntry>;
}) {
  const { accountId, messages } = props;
  return (
    <ChatPersonContext
      value={{
        channelId: "",
        accountId,
        selfPersonId: resolveSelfPersonId(accountId),
        revision: 0,
        onOpenChat: openNothing,
      }}
    >
      <div
        inert
        className="flex max-h-[calc(100vh-120px)] flex-col justify-end overflow-hidden text-[13px] leading-[18px]"
      >
        {messages.map((msg, index) => (
          <PeekMessage key={msg.id} msg={msg} isGroupStart={index === 0 || !msg.compact} />
        ))}
      </div>
    </ChatPersonContext>
  );
}
