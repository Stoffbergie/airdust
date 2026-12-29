import { useContext, useRef } from "react";

import type { ChatBodyBlock, ChatLinkView, QuotedMessageView } from "@airdust/contracts";

import { toDateKey } from "../lib/calendarDates.ts";
import {
  ChatMessageContext,
  ChatMessageNotesContext,
  ChatPersonContext,
} from "../lib/chatPersonContext.ts";
import { readMarkerLengthBefore } from "../lib/chatTextParts.ts";
import { isOnlyEmoji } from "../lib/emojiOnly.ts";
import { findPlacedFiles } from "../lib/messageFiles.ts";
import { useOwnEmojiCatalog } from "../lib/ownEmoji.ts";
import type { ChatEntry } from "../lib/workspaceTypes.ts";
import { ChatQuote } from "./ChatQuote.tsx";
import { ChatTable } from "./ChatTable.tsx";
import { ChatText } from "./ChatText.tsx";
import { CodeBlock } from "./CodeBlock.tsx";
import { LinkPreview } from "./LinkPreview.tsx";
import { MessageFiles } from "./MessageFiles.tsx";
import { QuotedMessage } from "./QuotedMessage.tsx";

/** Goes to a message that is quoted. Absent where a conversation can only be read. */
type OpenQuoted = ((quoted: QuotedMessageView, isClick: boolean) => Promise<void>) | undefined;

function EditedLabel() {
  return <span className="ml-1 text-[12px] text-ink-muted"> (edited)</span>;
}

function ChatBlock(props: {
  readonly block: ChatBodyBlock;
  readonly isEdited: boolean;
  readonly markerLength: number | undefined;
  /** The day it was sent, which "tomorrow" in its text is counted from. */
  readonly sentKey: string;
  readonly isAnswered: boolean;
  readonly onOpenChannel: (channelId: string) => void;
  readonly onOpenQuoted: OpenQuoted;
}) {
  const { onOpenQuoted } = props;
  const { kind, spans, quoted, language, hasHeader } = props.block;
  if (kind === "code") {
    return <CodeBlock code={spans.map((span) => span.text).join("")} language={language} />;
  }
  if (kind === "table") {
    return <ChatTable spans={spans} hasHeader={hasHeader} onOpenChannel={props.onOpenChannel} />;
  }
  if (kind === "quote") {
    const words = (
      <ChatText
        spans={spans}
        markerLength={props.markerLength}
        onOpenChannel={props.onOpenChannel}
      />
    );
    if (quoted === undefined) return <ChatQuote>{words}</ChatQuote>;
    const canOpen = quoted.messageId !== undefined && onOpenQuoted !== undefined;
    return (
      <QuotedMessage
        quoted={quoted}
        isSmall={props.isAnswered}
        onOpen={canOpen ? (isClick) => onOpenQuoted(quoted, isClick) : undefined}
      >
        {words}
      </QuotedMessage>
    );
  }
  return (
    <div>
      <ChatText
        spans={spans}
        markerLength={props.markerLength}
        sentKey={props.sentKey}
        suffix={props.isEdited ? <EditedLabel /> : null}
        onOpenChannel={props.onOpenChannel}
      />
    </div>
  );
}

function keyedLinks(links: ReadonlyArray<ChatLinkView>) {
  const seen = new Map<string, number>();
  return links.map((link) => {
    const base = `${link.url} ${link.title} ${link.pictureId ?? ""}`;
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    return { key: count === 0 ? base : `${base} #${String(count)}`, link };
  });
}

/** Text, quotes, code, links and files of one Teams or Slack message. */
export function ChatMessageContent(props: {
  readonly msg: ChatEntry;
  readonly onOpenChannel: (channelId: string) => void;
  readonly onOpenQuoted?: OpenQuoted;
}) {
  const { msg } = props;
  const isEdited = msg.edited === true;
  const { accountId, revision } = useContext(ChatPersonContext);
  const ownEmoji = useOwnEmojiCatalog(accountId, revision);
  const notesRef = useRef<HTMLDivElement>(null);
  const size = isOnlyEmoji(msg.blocks, ownEmoji.names) ? "text-[30px] leading-[1.3]" : "";
  const placed = new Set(findPlacedFiles(msg, msg.blocks));
  const filesBelow = msg.attachments.filter((file) => !placed.has(file));
  const lastBlock = msg.blocks.at(-1);
  const editedText = isEdited && lastBlock?.kind === "text" ? lastBlock : undefined;
  return (
    <div className={`flex min-w-0 flex-col gap-2.5 [overflow-wrap:anywhere] ${size}`}>
      <ChatMessageContext value={msg}>
        <ChatMessageNotesContext value={notesRef}>
          {msg.blocks.map((block, index) =>
            block.kind === "pictures" ? (
              <MessageFiles
                key={`${msg.id}-${String(index)}`}
                itemId={msg.id}
                files={findPlacedFiles(msg, [block])}
              />
            ) : (
              <ChatBlock
                key={`${msg.id}-${String(index)}`}
                block={block}
                isEdited={block === editedText}
                markerLength={readMarkerLengthBefore(msg.blocks, index)}
                sentKey={toDateKey(msg.createdAt, false)}
                isAnswered={index === 0 && msg.answersReply === true}
                onOpenChannel={props.onOpenChannel}
                onOpenQuoted={props.onOpenQuoted}
              />
            ),
          )}
        </ChatMessageNotesContext>
      </ChatMessageContext>
      <div ref={notesRef} className="empty:hidden" />
      {keyedLinks(msg.links).map(({ key, link }) => (
        <LinkPreview key={key} itemId={msg.id} link={link} />
      ))}
      {filesBelow.length > 0 && <MessageFiles itemId={msg.id} files={filesBelow} />}
      {isEdited && editedText === undefined && <EditedLabel />}
    </div>
  );
}
