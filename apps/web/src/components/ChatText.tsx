import type { ReactNode } from "react";

import type { ChatTextSpan } from "@airdust/contracts";

import { splitChatText, type ChatTextPart } from "../lib/chatTextParts.ts";
import { openExternalLink } from "../lib/desktopHost.ts";

const LINK =
  "cursor-pointer underline decoration-hairline-strong underline-offset-[3px] hover:decoration-ink";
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

function spanClassName(span: ChatTextSpan): string {
  const names: Array<string> = [];
  if (span.bold === true) names.push("font-semibold");
  if (span.italic === true) names.push("italic");
  if (span.strike === true) names.push("line-through");
  if (span.code === true) {
    names.push("mx-px rounded-[4px] bg-ink/7 px-[3px] py-px font-mono text-[0.88em]");
  }
  if (span.mention === true) {
    names.push("mx-px rounded-[4px] bg-ink/7 box-decoration-clone px-[3px] py-px font-medium");
  }
  return names.join(" ");
}

function ExternalLink(props: {
  readonly href: string;
  readonly className: string;
  readonly children: ReactNode;
}) {
  return (
    <a
      href={props.href}
      title={props.href}
      onClick={(event) => {
        event.preventDefault();
        openExternalLink(props.href);
      }}
      className={`${LINK} ${props.className}`}
    >
      {props.children}
    </a>
  );
}

function ChatSpan(props: {
  readonly span: ChatTextSpan;
  readonly onOpenChannel: (channelId: string) => void;
}) {
  const { span, onOpenChannel } = props;
  const { channelId, href } = span;
  if (channelId !== undefined && href === undefined) {
    return (
      <button
        type="button"
        onClick={() => onOpenChannel(channelId)}
        className={`inline text-left font-medium ${LINK}`}
      >
        <span className={spanClassName({ ...span, mention: false })}>{span.text}</span>
      </button>
    );
  }
  const className = spanClassName(span);
  if (href === undefined) return <span className={className}>{span.text}</span>;
  const shape = BARE_LINK.test(span.text)
    ? "inline-block max-w-[min(100%,46ch)] truncate align-bottom"
    : "";
  return (
    <ExternalLink href={href} className={`${shape} ${className}`}>
      {span.text}
    </ExternalLink>
  );
}

function partLength(part: ChatTextPart): number {
  const spans = part.kind === "list" ? part.items.flatMap((item) => item.spans) : part.spans;
  return spans.reduce((total, span) => total + span.text.length + 1, 0);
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
    keyByOffset(spans, (span) => span.text.length).map(({ key, part }) => (
      <ChatSpan key={key} span={part} onOpenChannel={props.onOpenChannel} />
    ));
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
