import { type ReactNode, useContext } from "react";

import type { ChatTextSpan } from "@airdust/contracts";

import { ChatPersonContext } from "../lib/chatPersonContext.ts";
import { type ChatTextPart, groupLinks, splitChatText } from "../lib/chatTextParts.ts";
import { ChatPersonCard } from "./ChatPersonCard.tsx";
import { ExternalLink, MESSAGE_LINK } from "./ExternalLink.tsx";
import { OwnEmojiText } from "./OwnEmojiText.tsx";

/** Four spaces in front of a marker are one level deeper. */
const INSET_PER_SPACE_PX = 5;
const BARE_LINK = /^https?:\/\/\S+$/i;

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
        ? "mx-px inline-block rounded-[5px] bg-[var(--self-mention-bg)] box-decoration-clone px-1.5 pb-px leading-[19px] font-semibold text-[var(--self-mention-fg)] shadow-[inset_0_0_0_1px_var(--self-mention-ring)]"
        : "mx-px inline-block rounded-[5px] bg-[var(--mention-bg)] box-decoration-clone px-1.5 pb-px leading-[19px] font-semibold text-[var(--mention-fg)] shadow-[inset_0_0_0_1px_var(--mention-ring)]",
    );
  }
  return names.join(" ");
}

function ChatSpan(props: {
  readonly span: ChatTextSpan;
  readonly onOpenChannel: (channelId: string) => void;
}) {
  const { span, onOpenChannel } = props;
  const { channelId: activeChannelId, selfPersonId } = useContext(ChatPersonContext);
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
  const isSelfMention =
    span.mention === true &&
    (span.isForMe === true ||
      (selfPersonId !== undefined && span.personId?.toLowerCase() === selfPersonId));
  if (span.mention === true && span.personId !== undefined && activeChannelId.length > 0) {
    const name = span.text.replace(/^@/, "");
    const hoverTone = isSelfMention
      ? "hover:bg-[var(--self-mention-bg-hover)] focus-visible:bg-[var(--self-mention-bg-hover)]"
      : "hover:bg-[var(--mention-bg-hover)] focus-visible:bg-[var(--mention-bg-hover)]";
    return (
      <ChatPersonCard
        personId={span.personId}
        fallback={{ name, isSelf: isSelfMention }}
        trigger={
          <button
            type="button"
            className={`cursor-pointer transition-colors ${hoverTone} ${spanClassName(span, isSelfMention)}`}
          >
            {span.text}
          </button>
        }
      />
    );
  }
  return (
    <span className={spanClassName(span, isSelfMention)}>
      {span.code === true ? span.text : <OwnEmojiText text={span.text} />}
    </span>
  );
}

/** One link, of which only some words may be bold. */
function ChatLink(props: { readonly href: string; readonly spans: ReadonlyArray<ChatTextSpan> }) {
  const isBare = BARE_LINK.test(props.spans.map(({ text }) => text).join(""));
  const shape = isBare ? "inline-block max-w-[min(100%,46ch)] truncate align-bottom" : "";
  return (
    <ExternalLink href={props.href} className={shape}>
      {keyByOffset(props.spans, ({ text }) => text.length).map(({ key, part }) => (
        <span key={key} className={spanClassName(part)}>
          {part.text}
        </span>
      ))}
    </ExternalLink>
  );
}

function textLength(spans: ReadonlyArray<ChatTextSpan>): number {
  return spans.reduce((total, span) => total + span.text.length + 1, 0);
}

function partLength(part: ChatTextPart): number {
  return textLength(part.kind === "list" ? part.items.flatMap((item) => item.spans) : part.spans);
}

type ChatListItem = Extract<ChatTextPart, { kind: "list" }>["items"][number];

/** Markers stand in the text, so that a copied list keeps each one on the line of its item. */
function ChatTextList(props: {
  readonly items: ReadonlyArray<ChatListItem>;
  readonly className: string;
  readonly children: (item: ChatListItem) => ReactNode;
}) {
  const hasLongMarker = props.items.some((item) => item.marker.length > 2);
  const inset = hasLongMarker ? "pl-7" : "pl-5";
  const markerPlace = hasLongMarker ? "-ml-7 w-7" : "-ml-5 w-5";
  return (
    <ul className={`flex flex-col gap-0.5 ${inset} ${props.className}`}>
      {keyByOffset(props.items, (item) => item.spans.length).map(({ key, part: item }) => (
        <li
          key={key}
          className="whitespace-pre-wrap"
          style={{ marginLeft: item.indent * INSET_PER_SPACE_PX }}
        >
          <span className={`inline-block text-ink-muted tabular-nums ${markerPlace}`}>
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
  readonly onOpenChannel: (channelId: string) => void;
}) {
  const parts = splitChatText(props.spans);
  const renderSpans = (spans: ReadonlyArray<ChatTextSpan>) =>
    keyByOffset(groupLinks(spans), textLength).map(({ key, part }) => {
      const [first] = part;
      if (first === undefined) return null;
      if (first.href !== undefined) return <ChatLink key={key} href={first.href} spans={part} />;
      return <ChatSpan key={key} span={first} onOpenChannel={props.onOpenChannel} />;
    });
  return keyByOffset(parts, partLength).map(({ key, part }) => {
    const suffix = part === parts.at(-1) ? props.suffix : null;
    const spacing = part.isSpaced ? "mt-2.5" : "mt-0.5 first:mt-0";
    if (part.kind === "paragraph") {
      return (
        <p key={key} className={`whitespace-pre-wrap ${spacing}`}>
          {renderSpans(part.spans)}
          {suffix}
        </p>
      );
    }
    return (
      <ChatTextList key={key} items={part.items} className={spacing}>
        {(item) => (
          <>
            {renderSpans(item.spans)}
            {item === part.items.at(-1) && suffix}
          </>
        )}
      </ChatTextList>
    );
  });
}
