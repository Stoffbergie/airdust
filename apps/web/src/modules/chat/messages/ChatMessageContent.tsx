import { useContext, useMemo, useRef } from "react";

import type { ChatBodyBlock, QuotedMessageView } from "@airdust/contracts";

import type { ChatEntry } from "../../../workspace/workspaceTypes.ts";
import { isOnlyEmoji } from "../../emoji/emojiOnly.ts";
import { useOwnEmojiCatalog } from "../../emoji/ownEmoji.ts";
import {
  ChatMessageContext,
  ChatMessageNotesContext,
  ChatPersonContext,
} from "../people/chatPersonContext.ts";
import { ChatQuote } from "./ChatQuote.tsx";
import { ChatTable } from "./ChatTable.tsx";
import { ChatText } from "./ChatText.tsx";
import { isQuotedFromElsewhere, nameBlocks, readMarkerLengthBefore } from "./chatTextParts.ts";
import { namesDayOrClock, readOwnWords } from "./chatTimeParts.ts";
import { CodeBlock } from "./CodeBlock.tsx";
import { findPlacedFiles } from "./messageFiles.ts";
import { MessageFiles } from "./MessageFiles.tsx";
import { isOnlyCardLink, listLinkCards } from "./messageLinkCards.ts";
import { MessageLinks } from "./MessageLinks.tsx";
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
  /** When it was sent, which "tomorrow" in its text is counted from. */
  readonly sentAt: number;
  readonly isOnlyText: boolean;
  readonly ownWords: string;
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
        isFromElsewhere={isQuotedFromElsewhere(quoted)}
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
    <div className="relative">
      <div data-rising-text="">
        <ChatText
          spans={spans}
          markerLength={props.markerLength}
          sentAt={props.sentAt}
          isOnlyText={props.isOnlyText}
          ownWords={props.ownWords}
          suffix={props.isEdited ? <EditedLabel /> : null}
          onOpenChannel={props.onOpenChannel}
        />
      </div>
    </div>
  );
}

/** Whether one text says all there is, and no message it answers may be about another day or clock. */
function saysItAlone({ id, parentId = id, hasHiddenAnswer, blocks }: ChatEntry): boolean {
  if (parentId !== id || hasHiddenAnswer === true) return false;
  const own = blocks.filter(({ kind }) => kind !== "quote" && kind !== "pictures");
  const quotes = blocks.filter(({ kind }) => kind === "quote");
  return own.length === 1 && !quotes.some(({ spans }) => namesDayOrClock(spans));
}

/** Text, quotes, code, links and files of one Teams or Slack message. */
export function ChatMessageContent(props: {
  readonly msg: ChatEntry;
  /** Whether it has to show every word that was sent, also those that a card repeats. */
  readonly isAsSent?: boolean | undefined;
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
  const cards = useMemo(() => listLinkCards(msg, accountId), [msg, accountId]);
  const isCardEnough = props.isAsSent !== true && isOnlyCardLink(msg, cards);
  const blocks = isCardEnough ? msg.blocks.filter(({ kind }) => kind === "quote") : msg.blocks;
  const names = nameBlocks(blocks);
  const lastBlock = msg.blocks.at(-1);
  const isOnlyText = saysItAlone(msg);
  const ownWords = readOwnWords(msg.blocks);
  const editedText = isEdited && lastBlock?.kind === "text" ? lastBlock : undefined;
  return (
    <div
      data-rising-parts=""
      className={`flex min-w-0 flex-col gap-2.5 [overflow-wrap:anywhere] ${size}`}
    >
      <ChatMessageContext value={msg}>
        <ChatMessageNotesContext value={notesRef}>
          {blocks.map((block, index) =>
            block.kind === "pictures" ? (
              <MessageFiles
                key={names[index]}
                itemId={msg.id}
                files={findPlacedFiles(msg, [block])}
              />
            ) : (
              <ChatBlock
                key={names[index]}
                block={block}
                isEdited={block === editedText}
                markerLength={readMarkerLengthBefore(blocks, index)}
                sentAt={msg.createdAt}
                isOnlyText={isOnlyText}
                ownWords={ownWords}
                isAnswered={index === 0 && msg.answersReply === true}
                onOpenChannel={props.onOpenChannel}
                onOpenQuoted={props.onOpenQuoted}
              />
            ),
          )}
        </ChatMessageNotesContext>
      </ChatMessageContext>
      <div ref={notesRef} className="empty:hidden" />
      <MessageLinks msg={msg} cards={cards} />
      {filesBelow.length > 0 && <MessageFiles itemId={msg.id} files={filesBelow} />}
      {isEdited && editedText === undefined && <EditedLabel />}
    </div>
  );
}
