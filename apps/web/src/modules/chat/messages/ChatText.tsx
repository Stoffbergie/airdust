import { type ComponentProps, Fragment, type ReactNode, useContext } from "react";

import type { ChatTextSpan } from "@airdust/contracts";
import { showsItsAddress } from "@airdust/shared/links/webAddressNames";

import { MessageTimeChip } from "../../calendar/times/MessageTimeChip.tsx";
import { OwnEmojiText } from "../../emoji/OwnEmojiText.tsx";
import { ExternalLink, MESSAGE_LINK } from "../../links/ExternalLink.tsx";
import { LinkPeek } from "../../links/LinkPeek.tsx";
import { ChatGroupCard } from "../people/ChatGroupCard.tsx";
import { ChatPersonCard } from "../people/ChatPersonCard.tsx";
import {
  ChatMessageContext,
  ChatPersonContext,
  type ChatPersonContextValue,
} from "../people/chatPersonContext.ts";
import {
  type ChatTextPart,
  CONTINUED_SPACES,
  groupLinks,
  readMarkerLength,
  splitChatText,
} from "./chatTextParts.ts";
import { splitAtTimes } from "./chatTimeParts.ts";

const INSET_PER_SPACE_PX = 5;
const LIST_START_PX = 10;
const BULLET_WIDTH_PX = 18;
const DIGIT_WIDTH_PX = 9;
const HEADING_SIZE: Readonly<Record<number, string>> = {
  1: "text-[1.3em] leading-[1.35]",
  2: "text-[1.15em] leading-[1.4]",
};
const HEADING_LOOK: Readonly<Record<number, string>> = {
  1: `mt-3 first:mt-0 ${HEADING_SIZE[1] ?? ""}`,
  2: `mt-3 first:mt-0 ${HEADING_SIZE[2] ?? ""}`,
  3: "mt-2.5 first:mt-0",
};

function keyByOffset<T>(
  parts: ReadonlyArray<T>,
  lengthOf: (part: T) => number,
): ReadonlyArray<{ readonly key: string; readonly part: T }> {
  let offset = 0;
  return parts.map((part) => {
    const key = `at-${String(offset)}`;
    offset += lengthOf(part) + 1;
    return { key, part };
  });
}

function spanClassName(span: ChatTextSpan, isSelfMention = false): string {
  const names: Array<string> = [];
  if (span.bold === true) names.push("font-semibold");
  if (span.italic === true) names.push("italic");
  if (span.underline === true && span.strike === true) {
    names.push("[text-decoration-line:underline_line-through] underline-offset-2");
  } else if (span.underline === true) names.push("underline underline-offset-2");
  else if (span.strike === true) names.push("line-through");
  if (span.code === true) {
    names.push("mx-px rounded-[4px] bg-ink/7 px-[3px] py-px font-mono text-[0.88em]");
  }
  if (span.mention === true) {
    names.push(
      isSelfMention
        ? "mx-px inline-block rounded-[5px] bg-[var(--self-mention-bg)] box-decoration-clone px-1.5 pb-px leading-[19px] font-semibold text-[var(--self-mention-fg)]"
        : "mx-px inline-block rounded-[5px] bg-[var(--mention-bg)] box-decoration-clone px-1.5 pb-px leading-[19px] font-semibold text-[var(--mention-fg)]",
    );
  }
  return names.join(" ");
}

/** Whether a mention without a person names a group: Slack's other ones are for a whole channel. */
function isSlackGroup(accountId: string | undefined, text: string): boolean {
  return accountId?.startsWith("slack:") === true && /^@(?!(?:here|channel|everyone)$)/.test(text);
}

/** Older messages only say a name, and a `#` in front of it makes that a link to the channel. */
function isForEveryoneHere(span: ChatTextSpan, ownNames: ReadonlyArray<string> = []): boolean {
  if (span.everyoneId !== undefined) return true;
  if (span.personId !== undefined || span.groupId !== undefined) return false;
  return !span.text.startsWith("#") && ownNames.includes(span.text.replace(/^@/, ""));
}

/** Whether a mention names the signed-in person, a group they are in or everyone in their chat. */
function isForPerson(
  span: ChatTextSpan,
  { selfPersonId, ownNames }: ChatPersonContextValue,
  isFromElsewhere: boolean,
): boolean {
  if (span.mention !== true) return false;
  if (span.isForMe === true) return true;
  if (selfPersonId !== undefined && span.personId?.toLowerCase() === selfPersonId) return true;
  return !isFromElsewhere && isForEveryoneHere(span, ownNames);
}

function MentionButton({
  span,
  isSelfMention,
  ...triggerProps
}: ComponentProps<"button"> & {
  readonly span: ChatTextSpan;
  readonly isSelfMention: boolean;
}) {
  const hoverTone = isSelfMention
    ? "hover:bg-[var(--self-mention-bg-hover)] focus-visible:bg-[var(--self-mention-bg-hover)]"
    : "hover:bg-[var(--mention-bg-hover)] focus-visible:bg-[var(--mention-bg-hover)]";
  return (
    <button
      {...triggerProps}
      type="button"
      className={`cursor-pointer transition-colors ${hoverTone} ${spanClassName(span, isSelfMention)}`}
    >
      {span.text}
    </button>
  );
}

function ChatSpan(props: {
  readonly span: ChatTextSpan;
  readonly isFromElsewhere: boolean;
  readonly onOpenChannel: (channelId: string) => void;
}) {
  const { span, isFromElsewhere, onOpenChannel } = props;
  const context = useContext(ChatPersonContext);
  const { channelId: activeChannelId, accountId, onShowPeople } = context;
  const message = useContext(ChatMessageContext);
  const { channelId } = span;
  if (channelId !== undefined) {
    return (
      <button
        type="button"
        onClick={() => onOpenChannel(channelId)}
        className={`inline text-left font-medium ${MESSAGE_LINK}`}
      >
        <span className={spanClassName({ ...span, mention: false })}>{span.text}</span>
      </button>
    );
  }
  const isSelfMention = isForPerson(span, context, isFromElsewhere);
  if (span.mention === true && activeChannelId.length > 0) {
    const name = span.text.replace(/^@/, "");
    const trigger = <MentionButton span={span} isSelfMention={isSelfMention} />;
    if (span.personId !== undefined) {
      const fallback = { name, isSelf: isSelfMention };
      return (
        <ChatPersonCard
          personId={span.personId}
          fallback={fallback}
          trigger={trigger}
          opensChatOnClick
        />
      );
    }
    if (message !== undefined && isSlackGroup(accountId, span.text)) {
      return <ChatGroupCard key={name} handle={name} trigger={trigger} />;
    }
    if (onShowPeople !== undefined && context.ownNames?.includes(name) === true) {
      return (
        <MentionButton
          span={span}
          isSelfMention={isSelfMention}
          onClick={() => onShowPeople("everyone here")}
        />
      );
    }
  }
  return (
    <span className={spanClassName(span, isSelfMention)}>
      {span.code === true ? span.text : <OwnEmojiText text={span.text} />}
    </span>
  );
}

/** One link, of which only some words may be bold. */
function ChatLink(props: { readonly href: string; readonly spans: ReadonlyArray<ChatTextSpan> }) {
  const { channelId } = useContext(ChatPersonContext);
  const label = props.spans.map(({ text }) => text).join("");
  const isAddress = /^https?:\/\/\S+$/i.test(label) || showsItsAddress(label, props.href);
  const shape = isAddress ? "inline-block max-w-[min(100%,46ch)] truncate align-bottom" : "";
  const words = keyByOffset(props.spans, ({ text }) => text.length).map(({ key, part }) => (
    <span key={key} className={spanClassName(part)}>
      {part.text}
    </span>
  ));
  const Link = channelId.length > 0 && /^https?:/i.test(props.href) ? LinkPeek : ExternalLink;
  return (
    <Link key={props.href} href={props.href} className={shape}>
      {words}
    </Link>
  );
}

function textLength(spans: ReadonlyArray<ChatTextSpan>): number {
  return spans.reduce((total, span) => total + span.text.length + 1, 0);
}

function partLength(part: ChatTextPart): number {
  return textLength(part.kind === "list" ? part.items.flatMap((item) => item.spans) : part.spans);
}

/** Splits the words of an entry where a heading starts or ends. */
function groupHeadings(spans: ReadonlyArray<ChatTextSpan>) {
  const groups: Array<Array<ChatTextSpan>> = [];
  for (const span of spans) {
    const last = groups.at(-1);
    if (last !== undefined && last[0]?.heading === span.heading) last.push(span);
    else groups.push([span]);
  }
  return keyByOffset(groups, textLength);
}

type ChatListItem = Extract<ChatTextPart, { kind: "list" }>["items"][number];

/** The room for a marker and the space behind it, so that the words of all entries line up. */
function markerWidth(length: number): number {
  return length <= 2 ? BULLET_WIDTH_PX : LIST_START_PX + (length - 1) * DIGIT_WIDTH_PX;
}

/** Markers stand in the text, so that a copied list keeps each one on the line of its item. */
function ChatTextList(props: {
  readonly items: ReadonlyArray<ChatListItem>;
  readonly className: string;
  readonly children: (item: ChatListItem) => ReactNode;
}) {
  const width = markerWidth(readMarkerLength(props.items));
  return (
    <ul
      className={`flex flex-col gap-0.5 ${props.className}`}
      style={{ paddingLeft: LIST_START_PX + width }}
    >
      {keyByOffset(props.items, (item) => item.spans.length).map(({ key, part: item }) => (
        <li
          key={key}
          className="whitespace-pre-wrap"
          style={{ marginLeft: item.indent * INSET_PER_SPACE_PX }}
        >
          <span
            className="inline-block text-ink-muted tabular-nums"
            style={{ minWidth: width, marginLeft: -width }}
          >
            {`${item.marker} `}
          </span>
          {props.children(item)}
        </li>
      ))}
    </ul>
  );
}

/** Message text in paragraphs and lists, with its links, mentions and channel names. */
export function ChatText(props: {
  readonly spans: ReadonlyArray<ChatTextSpan>;
  readonly suffix?: ReactNode;
  /** The longest marker of the list above, when the text may go on with its last entry. */
  readonly markerLength?: number | undefined;
  /** When it was sent. With it, a day and time in the text can be added to the calendar. */
  readonly sentAt?: number | undefined;
  /** Whether the message has no other text, apart from what it quotes. */
  readonly isOnlyText?: boolean | undefined;
  /** All the words of the message, as these can be a part of them. */
  readonly ownWords?: string | undefined;
  /** Whether it was passed on from a conversation the person may not be in. */
  readonly isFromElsewhere?: boolean | undefined;
  readonly onOpenChannel: (channelId: string) => void;
}) {
  const parts = splitChatText(props.spans, props.markerLength !== undefined);
  const isWholeMessage =
    props.isOnlyText === true && parts.length === 1 && parts[0]?.kind === "paragraph";
  const sent = { sentAt: props.sentAt, isWholeMessage, ownWords: props.ownWords ?? "" };
  const entryStart = LIST_START_PX + markerWidth(props.markerLength ?? 1);
  const renderWords = (spans: ReadonlyArray<ChatTextSpan>) =>
    keyByOffset(groupLinks(spans), textLength).map(({ key, part }) => {
      const [first] = part;
      if (first === undefined) return null;
      if (first.href !== undefined) return <ChatLink key={key} href={first.href} spans={part} />;
      return (
        <ChatSpan
          key={key}
          span={first}
          isFromElsewhere={props.isFromElsewhere === true}
          onOpenChannel={props.onOpenChannel}
        />
      );
    });
  const renderSpans = (spans: ReadonlyArray<ChatTextSpan>) =>
    keyByOffset(splitAtTimes(spans, sent), ({ spans }) => textLength(spans)).map(
      ({ key, part: { time, spans: words } }) =>
        time === undefined ? (
          <Fragment key={key}>{renderWords(words)}</Fragment>
        ) : (
          <MessageTimeChip key={key} time={time}>
            {renderWords(words)}
          </MessageTimeChip>
        ),
    );
  return keyByOffset(parts, partLength).map(({ key, part }) => {
    const suffix = part === parts.at(-1) ? props.suffix : null;
    const spacing = part.isSpaced ? "mt-2.5" : "mt-0.5 first:mt-0";
    if (part.kind === "paragraph") {
      const heading = HEADING_LOOK[part.spans[0]?.heading ?? 0];
      const deeper = (part.inset - CONTINUED_SPACES) * INSET_PER_SPACE_PX;
      return (
        <p
          key={key}
          className={`whitespace-pre-wrap ${heading ?? spacing}`}
          style={{ paddingLeft: part.inset > 0 ? entryStart + deeper : 0 }}
        >
          {renderSpans(part.spans)}
          {suffix}
        </p>
      );
    }
    return (
      <ChatTextList key={key} items={part.items} className={spacing}>
        {(item) => (
          <>
            {groupHeadings(item.spans).map(({ key, part: spans }) => (
              <span key={key} className={HEADING_SIZE[spans[0]?.heading ?? 0]}>
                {renderSpans(spans)}
              </span>
            ))}
            {item === part.items.at(-1) && suffix}
          </>
        )}
      </ChatTextList>
    );
  });
}
