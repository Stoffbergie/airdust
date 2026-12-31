import { ChevronRight, UserRound, UsersRound } from "lucide-react";
import type { ReactNode } from "react";

import { CHAT_KIND_LABELS, type ChatKind } from "../../lib/search/browseChats.ts";
import { extractExactWords } from "../../lib/search/matchedWords.ts";
import { formatResultTime, type SearchClock } from "../../lib/search/resultTime.ts";
import type { SearchRow } from "../../lib/search/searchRows.ts";
import type { ChatChannel, DirectMessageThread } from "../../lib/workspaceTypes.ts";
import { AvatarBadge } from "../ui/avatar-badge.tsx";
import { ChannelEmblem } from "../ui/channel-emblem.tsx";
import { MatchedText } from "./MatchedText.tsx";
import { SearchCommandGlyph } from "./SearchCommandGlyph.tsx";
import { SearchPreviewKey } from "./SearchPreviewKey.tsx";
import { SearchResultPicture } from "./SearchResultPicture.tsx";

const TITLE_SHAPE = "min-w-0 max-w-[78%] shrink truncate text-ink";
const TITLE_CLASS = `${TITLE_SHAPE} font-[550]`;
const UNREAD_TITLE_CLASS = `${TITLE_SHAPE} font-[700]`;
const NOTE_CLASS = "min-w-0 flex-1 truncate text-[13px] text-ink-muted";
const LINE_CLASS = "h-11 w-full gap-3 px-3";
const UNDER_CHAT_CLASS =
  "relative ml-11 h-9 w-[calc(100%-44px)] gap-[9px] pr-3 pl-1.5 before:pointer-events-none before:absolute before:-left-5 before:w-5 before:rounded-bl-[13px] before:border-b-[1.5px] before:border-l-[1.5px] before:border-hairline-strong";
/** The curved line starts at the chat, or where the line to the message above it curves away. */
const CURVE_CLASSES = {
  first: "before:-top-1.5 before:h-[25px]",
  later: "before:-top-[30px] before:h-[49px]",
};
const END_CLASS = "ml-auto shrink-0 text-[13px] text-ink-muted tabular-nums";

export interface SearchRowContext {
  /** What was typed, which a close search leaves a part out of. */
  readonly text: string;
  readonly words: ReadonlyArray<string>;
  readonly clock: SearchClock;
  readonly chats: ReadonlyMap<string, ChatChannel | DirectMessageThread>;
  readonly isPreviewOpen: boolean;
  readonly onTogglePreview: () => void;
  /** Where the chats are that have the same name as another. */
  readonly places: ReadonlyMap<string, string>;
  /** Whether the heading above a chat already says where it is. */
  readonly isUnderPlace: boolean;
}

type RowOf<Kind extends SearchRow["kind"]> = Extract<SearchRow, { readonly kind: Kind }>;

/** What is unread in a chat: every message to the person, in a channel only what comes to the inbox. */
function countUnread(chat: ChatChannel | DirectMessageThread | undefined): number {
  if (chat === undefined) return 0;
  return "unreadForUser" in chat ? chat.unreadForUser : chat.unread;
}

interface ResultLineProps {
  readonly row: RowOf<"result">;
  readonly context: SearchRowContext;
  readonly isSelected: boolean;
}

function ResultEnd({ row, context, isSelected }: ResultLineProps) {
  if (isSelected) {
    return <SearchPreviewKey isOpen={context.isPreviewOpen} onToggle={context.onTogglePreview} />;
  }
  return <span className={END_CLASS}>{formatResultTime(row.result, context.clock)}</span>;
}

function ResultLine(props: ResultLineProps) {
  const { row, context } = props;
  const { result } = row;
  const { text, words, clock, chats, places } = context;
  const exactWords = extractExactWords(text);
  const isWholeChat = result.targetId === undefined && result.chatId !== undefined;
  const chat = isWholeChat ? chats.get(result.chatId ?? "") : undefined;
  const place = chat === undefined ? undefined : places.get(chat.id);
  const where = result.note === "" ? (place ?? chat?.workspaceName) : place;
  const isWhereKnown =
    context.isUnderPlace && (place ?? chat?.workspaceName) === chat?.workspaceName;
  const parts = [isWhereKnown ? undefined : where, result.note];
  const note = parts.filter(Boolean).join(" · ");
  const unread = countUnread(chat);
  return (
    <>
      <SearchResultPicture result={result} chat={chat} clock={clock} />
      <span className={unread > 0 ? UNREAD_TITLE_CLASS : TITLE_CLASS}>
        <MatchedText
          text={result.title}
          words={words}
          exactWords={exactWords}
          allowMidWord={result.kind === "file"}
          boldClass="font-[750]"
        />
      </span>
      <span className={NOTE_CLASS}>
        <MatchedText
          text={context.isPreviewOpen ? "" : note}
          words={words}
          exactWords={exactWords}
          boldClass="font-semibold text-ink"
        />
      </span>
      {unread > 0 && (
        <span className="shrink-0 text-[13px] font-[650] text-ink tabular-nums">
          {unread}
          <span className="sr-only"> unread</span>
        </span>
      )}
      <ResultEnd {...props} />
    </>
  );
}

/** A message under its chat, which already says where it was written. */
function MessageLine(props: ResultLineProps) {
  const { row, context } = props;
  const { title, note, writer = "", initials = "", tint, avatarUrl, email } = row.result;
  const matches = { words: context.words, exactWords: extractExactWords(context.text) };
  return (
    <>
      <AvatarBadge
        initials={initials}
        tint={tint}
        avatarUrl={avatarUrl}
        senderEmail={email}
        size="reply"
      />
      <span className="min-w-0 flex-1 truncate text-ink">
        <span className="mr-1 text-ink-muted">
          <MatchedText text={writer} {...matches} boldClass="font-semibold text-ink" />
          <span className="sr-only"> in {title}</span>
        </span>{" "}
        <MatchedText text={note} {...matches} boldClass="font-[650]" />
      </span>
      <ResultEnd {...props} />
    </>
  );
}

function CloseLine({
  row,
  context,
}: {
  readonly row: RowOf<"close">;
  readonly context: SearchRowContext;
}) {
  const { query, leftOut, first, count, hasMore } = row.close;
  const { text } = context;
  return (
    <>
      <SearchResultPicture result={first} chat={undefined} clock={context.clock} />
      <span className={TITLE_CLASS}>
        {leftOut === undefined ? (
          query
        ) : (
          <>
            {text.slice(0, leftOut.start)}
            <s className="text-ink-muted">{text.slice(leftOut.start, leftOut.end)}</s>
            {text.slice(leftOut.end)}
          </>
        )}
      </span>
      <span className={END_CLASS}>
        {count}
        {hasMore ? "+" : ""} {count === 1 && !hasMore ? "result" : "results"}
      </span>
    </>
  );
}

function ChatKindSign({ chatKind }: { readonly chatKind: ChatKind }) {
  if (chatKind === "channels") return <ChannelEmblem size="sm" />;
  const Sign = chatKind === "groups" ? UsersRound : UserRound;
  return (
    <span
      aria-hidden="true"
      className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-avatar-blank text-ink-secondary"
    >
      <Sign size={13} strokeWidth={2.2} />
    </span>
  );
}

function BrowseLine({ row }: { readonly row: RowOf<"browse"> }) {
  return (
    <>
      <ChatKindSign chatKind={row.chatKind} />
      <span className={TITLE_CLASS}>{CHAT_KIND_LABELS[row.chatKind]}</span>
      <span className={`flex items-center gap-2 ${END_CLASS}`}>
        {row.count}
        <ChevronRight size={14} strokeWidth={2.2} aria-hidden="true" />
      </span>
    </>
  );
}

function CommandLine({ row }: { readonly row: RowOf<"command"> }) {
  return (
    <>
      <SearchCommandGlyph icon={row.command.icon} />
      <span className={TITLE_CLASS}>{row.command.label}</span>
    </>
  );
}

function renderLine(row: SearchRow, context: SearchRowContext, isSelected: boolean): ReactNode {
  if (row.kind === "command") return <CommandLine row={row} />;
  if (row.kind === "browse") return <BrowseLine row={row} />;
  if (row.kind === "close") return <CloseLine row={row} context={context} />;
  if (row.underChat !== undefined)
    return <MessageLine row={row} context={context} isSelected={isSelected} />;
  return <ResultLine row={row} context={context} isSelected={isSelected} />;
}

/** One line of the search window. The pointer selects it by moving, as the list can move under it. */
export function SearchRowLine(props: {
  readonly id: string;
  readonly row: SearchRow;
  readonly context: SearchRowContext;
  readonly isSelected: boolean;
  readonly onSelect: () => void;
  readonly onRun: () => void;
}) {
  const { row, isSelected } = props;
  const underChat = row.kind === "result" ? row.underChat : undefined;
  const shapeClass =
    underChat === undefined ? LINE_CLASS : `${UNDER_CHAT_CLASS} ${CURVE_CLASSES[underChat]}`;
  return (
    <button
      id={props.id}
      type="button"
      role="option"
      tabIndex={-1}
      aria-selected={isSelected}
      onMouseMove={isSelected ? undefined : props.onSelect}
      onClick={props.onRun}
      className={`flex ${shapeClass} cursor-pointer items-center rounded-[10px] text-left text-[14px] hover:[transition:--avatar-ground_80ms_step-end_allow-discrete] ${
        isSelected ? "[--avatar-ground:color-mix(in_oklab,var(--ink)_6%,var(--sheet-canvas))]" : ""
      }`}
    >
      {renderLine(row, props.context, isSelected)}
    </button>
  );
}
