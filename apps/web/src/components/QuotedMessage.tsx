import {
  type FocusEvent,
  type MouseEvent,
  type ReactNode,
  type SyntheticEvent,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";

import type { QuotedMessageView } from "@airdust/contracts";

import { pointAtMessage, stopPointingAt } from "../lib/pointedMessage.ts";
import { AvatarBadge } from "./ui/avatar-badge.tsx";

/** Tells whether words that are cut off have more to show, also after their width changed. */
function useHasMore(isOpen: boolean) {
  const wordsRef = useRef<HTMLDivElement>(null);
  const [hasMore, setHasMore] = useState(false);
  useLayoutEffect(() => {
    const words = wordsRef.current;
    if (words === null || isOpen) return;
    const measure = () => setHasMore(words.scrollHeight > words.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(words);
    return () => observer.disconnect();
  }, [isOpen]);
  return { wordsRef, hasMore };
}

function QuotedHeading({
  quoted,
  isSmall,
}: {
  readonly quoted: QuotedMessageView;
  readonly isSmall: boolean;
}) {
  const { author, isSelf, initials, tint, avatarUrl, time, place } = quoted;
  const hasPlace = place !== undefined;
  const fullSize = hasPlace ? "lg" : "reply";
  return (
    <div className={`flex items-center ${hasPlace ? "gap-2.5" : "gap-2"}`}>
      <AvatarBadge
        initials={initials}
        tint={tint}
        avatarUrl={avatarUrl}
        size={isSmall ? "xs" : fullSize}
      />
      <div className="min-w-0 leading-[18px]">
        <p className="flex items-baseline gap-2">
          <span
            className={`truncate font-semibold text-ink ${isSmall ? "text-[12.5px]" : "text-[13.5px]"}`}
          >
            {isSelf ? "You" : author}
          </span>
          <span className="shrink-0 text-[12px] text-ink-muted tabular-nums">{time}</span>
        </p>
        {hasPlace && <p className="truncate text-[12.5px] text-ink-muted">{place}</p>}
      </div>
    </div>
  );
}

/** The message a quote repeats, or one somebody passed on. Pressing it goes there. */
export function QuotedMessage(props: {
  readonly quoted: QuotedMessageView;
  readonly children: ReactNode;
  /** For a reply in a thread that answers another one there. */
  readonly isSmall: boolean;
  /** A click on the words may still become a double click, which selects one. */
  readonly onOpen?: ((isClick: boolean) => Promise<void>) | undefined;
}) {
  const { quoted, isSmall, onOpen } = props;
  const { messageId } = quoted;
  const [isLooking, setIsLooking] = useState(false);
  const [isOpen, setIsOpen] = useState(false);
  const { wordsRef, hasMore } = useHasMore(isOpen);
  useEffect(() => () => stopPointingAt(messageId), [messageId]);
  const open = (isClick: boolean) => {
    if (isLooking) return;
    setIsLooking(true);
    void onOpen?.(isClick).finally(() => setIsLooking(false));
  };
  const followPointing = ({ currentTarget: card }: SyntheticEvent<HTMLElement>) => {
    if (card.matches(":hover, :has(:focus-visible)")) pointAtMessage(messageId);
    else stopPointingAt(messageId);
  };
  const openFromWords = ({ currentTarget, target, detail }: MouseEvent<HTMLElement>) => {
    if (!(target instanceof Element) || !currentTarget.contains(target)) return;
    const isOnOther = target.closest("a, button") !== null;
    const isSelecting = detail > 1 || getSelection()?.isCollapsed === false;
    if (!isOnOther && !isSelecting) open(true);
  };
  const dropOldSelection = (event: MouseEvent<HTMLElement>) => {
    const isPlainPress = event.button === 0 && !event.ctrlKey && !event.shiftKey;
    if (event.detail === 1 && isPlainPress) getSelection()?.removeAllRanges();
  };
  const showFocused = ({ currentTarget: words, target }: FocusEvent<HTMLElement>) => {
    const isCutOff =
      words.scrollTop > 0 ||
      target.getBoundingClientRect().bottom > words.getBoundingClientRect().bottom;
    if (!hasMore || !isCutOff || !target.matches(":focus-visible")) return;
    flushSync(() => setIsOpen(true));
    target.scrollIntoView({ block: "nearest" });
  };
  const look = `relative mt-0.5 ${isSmall ? "" : "mb-1.5"} w-fit max-w-[min(100%,680px)] rounded-[12px] bg-ink/[0.035] [&_a_.font-mono]:bg-transparent`;
  const foldedLook = isSmall ? "line-clamp-2 [&_ul]:block" : "max-h-[100px] overflow-hidden";
  const cursor = isLooking ? "cursor-progress" : "cursor-pointer";
  return (
    <blockquote
      onPointerEnter={followPointing}
      onPointerLeave={followPointing}
      onFocus={followPointing}
      onBlur={followPointing}
      className={`${look} ${onOpen ? cursor : ""}`}
    >
      {isLooking && (
        <span className="absolute inset-y-3 left-0 w-0.5 animate-[airdust-appear_0ms_450ms_both]">
          <span className="block h-full animate-pulse rounded-full bg-accent motion-reduce:animate-none" />
        </span>
      )}
      {onOpen && (
        <button
          type="button"
          aria-label="Go to the quoted message"
          aria-disabled={isLooking}
          onClick={() => open(false)}
          className="absolute inset-0 cursor-[inherit] rounded-[12px]"
        />
      )}
      <div
        role="presentation"
        onMouseDown={onOpen && dropOldSelection}
        onClick={onOpen && openFromWords}
        className={`relative ${isSmall ? "px-3 py-1.5" : "px-3.5 py-2.5"}`}
      >
        <QuotedHeading quoted={quoted} isSmall={isSmall} />
        <div
          ref={wordsRef}
          onFocus={showFocused}
          className={`text-ink ${isSmall ? "mt-0.5 text-[13px] leading-[18px]" : "mt-1.5 text-[14px] leading-5"} ${isOpen ? "" : foldedLook}`}
        >
          {props.children}
        </div>
        {(hasMore || isOpen) && (
          <button
            type="button"
            aria-expanded={isOpen}
            onClick={() => setIsOpen(!isOpen)}
            className="mt-1 cursor-pointer rounded-[4px] text-[13px] font-medium text-ink-secondary hover:text-ink"
          >
            {isOpen ? "Show less" : "Show more"}
          </button>
        )}
      </div>
    </blockquote>
  );
}
