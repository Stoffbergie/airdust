import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import type { FocusedChatMessage } from "../../../workspace/workspaceTypes.ts";
import { useRoomForWritten } from "./useRoomForWritten.ts";

const NEWEST_MARGIN_PX = 40;
const LOAD_OLDER_MARGIN_PX = 240;

interface HeldRow {
  readonly row: Element;
  /** Measured from the top of the content, so scrolling does not change it. */
  readonly place: number;
  readonly scrollTop: number;
}

/** Whether the timeline moves along with new messages, and the last one that was at its end. */
interface Following {
  readonly isOn: boolean;
  readonly lastSeenId: string;
}

const TO_THE_END: Following = { isOn: true, lastSeenId: "" };

function distanceToEnd(viewport: HTMLElement): number {
  return viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop;
}

function measureTop(container: Element, row: Element): number {
  return row.getBoundingClientRect().top - container.getBoundingClientRect().top;
}

/** Holds the first message that starts on screen, or else the long one being read. */
function holdVisibleRow(viewport: HTMLElement, content: Element): HeldRow | null {
  const rows = [...content.querySelectorAll("[data-chat-message]:not([hidden])")];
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
  if (held === null || held.row.getClientRects().length === 0) return;
  const shift = Math.round(measureTop(content, held.row) - held.place);
  if (shift === 0) return;
  const wasCutOff = distanceToEnd(viewport) < 1;
  viewport.scrollTop = (wasCutOff ? held.scrollTop : viewport.scrollTop) + shift;
}

function readFollowing(viewport: HTMLElement, newestMessageId: string): Following {
  return { isOn: distanceToEnd(viewport) < NEWEST_MARGIN_PX, lastSeenId: newestMessageId };
}

/** Finds a message by its key, which stays the same once it was stored. */
function findRowByKey(content: Element, messageKey: string): Element | null {
  return content.querySelector(`[data-message-key="${CSS.escape(messageKey)}"]:not([hidden])`);
}

/** Finds the row of an opened message that has not been shown yet. */
function findOpenedRow(
  content: Element,
  opened: FocusedChatMessage | null,
  shown: FocusedChatMessage | null,
): Element | null {
  if (opened === null || opened === shown) return null;
  return content.querySelector(
    `[data-chat-message="${CSS.escape(opened.messageId)}"]:not([hidden])`,
  );
}

/** Scrolls to the end, but not past the row that was last there when many come in at once. */
function showEnd(viewport: HTMLElement, lastSeenRow: Element | null): void {
  viewport.scrollTop = viewport.scrollHeight;
  if (lastSeenRow === null) return;
  const { height } = lastSeenRow.getBoundingClientRect();
  const hiddenHeight = Math.max(0, height - viewport.clientHeight);
  viewport.scrollTop += Math.min(0, measureTop(viewport, lastSeenRow) + hiddenHeight);
}

/** Puts a row in the middle of the timeline, or at its top when the row is taller. */
function showRow(viewport: HTMLElement, row: Element): void {
  const spareHeight = viewport.clientHeight - row.getBoundingClientRect().height;
  viewport.scrollTop += measureTop(viewport, row) - Math.max(0, spareHeight / 2);
}

function showOpened(viewport: HTMLElement, row: Element, opened: FocusedChatMessage | null): void {
  if (opened?.opensAtEnd === true) showEnd(viewport, null);
  else showRow(viewport, row);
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

function isViewportVisible(
  viewport: HTMLDivElement | null,
  content: HTMLDivElement | null,
): viewport is HTMLDivElement {
  return viewport !== null && content !== null && viewport.clientHeight > 0;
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
  const followingRef = useRef(TO_THE_END);
  const heldRowRef = useRef<HeldRow | null>(null);
  const shownMessageRef = useRef<FocusedChatMessage | null>(null);
  const [idAtEnd, setIdAtEnd] = useState(openedMessage === null ? newestMessageId : "");

  const settle = useCallback(() => {
    const viewport = viewportRef.current;
    const content = contentRef.current;
    if (!isViewportVisible(viewport, content) || content === null || newestMessageId.length === 0) {
      return;
    }
    const openedRow = findOpenedRow(content, openedMessage, shownMessageRef.current);
    if (openedRow === null && !followingRef.current.isOn) {
      followHeldRow(viewport, content, heldRowRef.current);
    } else {
      const { lastSeenId } = followingRef.current;
      if (openedRow !== null) showOpened(viewport, openedRow, openedMessage);
      else showEnd(viewport, openedMessage === null ? null : findRowByKey(content, lastSeenId));
      if (openedRow !== null) shownMessageRef.current = openedMessage;
      followingRef.current = readFollowing(viewport, newestMessageId);
      setIdAtEnd(followingRef.current.isOn ? newestMessageId : "");
    }
    heldRowRef.current = holdVisibleRow(viewport, content);
  }, [openedMessage, newestMessageId]);

  const justWrittenId = isNewestSending ? newestMessageId : "";
  const showNewest = useCallback(() => {
    followingRef.current = TO_THE_END;
    setIdAtEnd(newestMessageId);
    settle();
  }, [newestMessageId, settle]);
  useRoomForWritten({ viewportRef, contentRef, justWrittenId, showNewest });
  useLayoutEffect(settle, [oldestMessageId, settle]);
  useResizeEffect(settle, viewportRef, contentRef);

  return {
    viewportRef,
    contentRef,
    isNewestVisible: newestMessageId.length === 0 || idAtEnd === newestMessageId,
    showNewest,
    onScroll: () => {
      const viewport = viewportRef.current;
      const content = contentRef.current;
      if (!isViewportVisible(viewport, content) || content === null) return;
      if (!followingRef.current.isOn) followHeldRow(viewport, content, heldRowRef.current);
      followingRef.current = readFollowing(viewport, newestMessageId);
      setIdAtEnd(followingRef.current.isOn ? newestMessageId : "");
      heldRowRef.current = holdVisibleRow(viewport, content);
      if (viewport.scrollTop < LOAD_OLDER_MARGIN_PX) onNearStart?.();
    },
  };
}
