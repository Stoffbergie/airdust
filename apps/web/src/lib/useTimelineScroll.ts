import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import type { FocusedChatMessage } from "./workspaceTypes.ts";

const NEWEST_MARGIN_PX = 40;
const LOAD_OLDER_MARGIN_PX = 240;

interface HeldRow {
  readonly row: Element;
  /** Measured from the top of the content, so scrolling does not change it. */
  readonly place: number;
  readonly scrollTop: number;
}

function distanceToEnd(viewport: HTMLElement): number {
  return viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop;
}

function measureTop(container: Element, row: Element): number {
  return row.getBoundingClientRect().top - container.getBoundingClientRect().top;
}

/** Holds the first message that starts on screen, or else the long one being read. */
function holdVisibleRow(viewport: HTMLElement, content: Element): HeldRow | null {
  const rows = [...content.querySelectorAll("[data-chat-message]")];
  const isStartVisible = (row: Element) => {
    const top = measureTop(viewport, row);
    return top >= 0 && top < viewport.clientHeight;
  };
  const row = rows.find(isStartVisible) ?? rows.findLast((it) => measureTop(viewport, it) < 0);
  if (row === undefined) return null;
  return { row, place: measureTop(content, row), scrollTop: viewport.scrollTop };
}

/** Keeps the held row in place when something above it grew or shrank. */
function followHeldRow(viewport: HTMLElement, content: Element, held: HeldRow | null): void {
  if (held === null || !held.row.isConnected) return;
  const shift = Math.round(measureTop(content, held.row) - held.place);
  if (shift === 0) return;
  const wasCutOff = distanceToEnd(viewport) < 1;
  viewport.scrollTop = (wasCutOff ? held.scrollTop : viewport.scrollTop) + shift;
}

/** Finds the row of an opened message that has not been shown yet. */
function findOpenedRow(
  content: Element,
  opened: FocusedChatMessage | null,
  shown: FocusedChatMessage | null,
): Element | null {
  if (opened === null || opened === shown) return null;
  return content.querySelector(`[data-chat-message="${CSS.escape(opened.messageId)}"]`);
}

/** Puts a row in the middle of the timeline, or at its top when the row is taller. */
function showRow(viewport: HTMLElement, row: Element): void {
  const spareHeight = viewport.clientHeight - row.getBoundingClientRect().height;
  viewport.scrollTop += measureTop(viewport, row) - Math.max(0, spareHeight / 2);
}

/** Runs a callback whenever the timeline or its content changes size. */
function useResizeEffect(
  onResize: () => void,
  viewportRef: RefObject<HTMLElement | null>,
  contentRef: RefObject<HTMLElement | null>,
): void {
  useEffect(() => {
    const observer = new ResizeObserver(onResize);
    if (viewportRef.current !== null) observer.observe(viewportRef.current);
    if (contentRef.current !== null) observer.observe(contentRef.current);
    return () => observer.disconnect();
  }, [onResize, viewportRef, contentRef]);
}

/**
 * Opens a timeline at its newest message, or at one opened from elsewhere, and holds the reading
 * position while it grows.
 */
export function useTimelineScroll(options: {
  readonly oldestMessageId: string;
  readonly newestMessageId: string;
  readonly openedMessage: FocusedChatMessage | null;
  /** True while the newest message, written here, is being sent. That always brings it into view. */
  readonly isNewestSending: boolean;
  readonly onNearStart?: (() => void) | undefined;
}) {
  const { oldestMessageId, newestMessageId, openedMessage, isNewestSending, onNearStart } = options;
  const viewportRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const followsNewestRef = useRef(true);
  const heldRowRef = useRef<HeldRow | null>(null);
  const shownMessageRef = useRef<FocusedChatMessage | null>(null);
  const [isNewestVisible, setIsNewestVisible] = useState(openedMessage === null);

  const settle = useCallback(() => {
    const viewport = viewportRef.current;
    const content = contentRef.current;
    if (viewport === null || content === null || newestMessageId.length === 0) return;
    const openedRow = findOpenedRow(content, openedMessage, shownMessageRef.current);
    if (openedRow !== null) {
      shownMessageRef.current = openedMessage;
      showRow(viewport, openedRow);
      followsNewestRef.current = distanceToEnd(viewport) < NEWEST_MARGIN_PX;
      setIsNewestVisible(followsNewestRef.current);
    } else if (followsNewestRef.current) {
      viewport.scrollTop = viewport.scrollHeight;
      setIsNewestVisible(true);
    } else {
      followHeldRow(viewport, content, heldRowRef.current);
    }
    heldRowRef.current = holdVisibleRow(viewport, content);
  }, [openedMessage, newestMessageId]);

  const justWrittenId = isNewestSending ? newestMessageId : "";
  useLayoutEffect(() => {
    if (justWrittenId.length > 0) followsNewestRef.current = true;
  }, [justWrittenId]);

  useLayoutEffect(settle, [oldestMessageId, justWrittenId, settle]);
  useResizeEffect(settle, viewportRef, contentRef);

  return {
    viewportRef,
    contentRef,
    isNewestVisible,
    showNewest: () => {
      followsNewestRef.current = true;
      setIsNewestVisible(true);
      settle();
    },
    onScroll: () => {
      const viewport = viewportRef.current;
      const content = contentRef.current;
      if (viewport === null || content === null) return;
      if (!followsNewestRef.current) followHeldRow(viewport, content, heldRowRef.current);
      const isAtEnd = distanceToEnd(viewport) < NEWEST_MARGIN_PX;
      followsNewestRef.current = isAtEnd;
      setIsNewestVisible(isAtEnd);
      heldRowRef.current = holdVisibleRow(viewport, content);
      if (viewport.scrollTop < LOAD_OLDER_MARGIN_PX) onNearStart?.();
    },
  };
}
