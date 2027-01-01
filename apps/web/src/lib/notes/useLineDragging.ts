import { type PointerEvent, type RefObject, useCallback, useEffect, useRef, useState } from "react";

import type { NoteBlock } from "@airdust/contracts";

import { isLineWithoutTime } from "./lineTicks.ts";
import { findMovingLines, moveLines, type MovingLines, resolveDropBefore } from "./noteMoving.ts";
import { readSelectedLines } from "./noteState.ts";
import type { NoteWriting } from "./noteWriting.ts";

const EDGE = 40;
const SCROLL_STEP = 14;

interface LineDragging {
  /** The text as it was when the dragging began. */
  readonly blocks: ReadonlyArray<NoteBlock>;
  readonly lines: MovingLines;
  /** The resolved line in front of which the moved ones will stand, if valid. */
  readonly before: number | undefined;
  readonly hasMoved: boolean;
  readonly clientY: number;
}

export interface GripPlace {
  readonly blockId: string;
  readonly top: number;
  /** Whether the line is something to do without a time. */
  readonly canHaveTime?: boolean;
}

function measureTop(root: HTMLElement, clientY: number): number {
  const page = root.parentElement!;
  return clientY - page.getBoundingClientRect().top + page.scrollTop;
}

/** Finds the line at a height, or the one below it when that is between two lines. */
function findLineAt(root: HTMLElement, clientY: number): HTMLElement | undefined {
  let low = 0;
  let high = root.children.length - 1;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    const isAbove = root.children[middle]!.getBoundingClientRect().bottom < clientY;
    if (isAbove) low = middle + 1;
    else high = middle;
  }
  const line = root.children[low];
  return line instanceof HTMLElement ? line : undefined;
}

function measureBoundaryTop(root: HTMLElement, before: number): number | undefined {
  if (before > 0 && before >= root.children.length) {
    const last = root.children[root.children.length - 1];
    return last instanceof HTMLElement
      ? measureTop(root, last.getBoundingClientRect().bottom)
      : undefined;
  }
  const next = root.children[before];
  if (next instanceof HTMLElement) return measureTop(root, next.getBoundingClientRect().top);
  const previous = root.children[before - 1];
  return previous instanceof HTMLElement
    ? measureTop(root, previous.getBoundingClientRect().bottom)
    : undefined;
}

/** Finds in front of which line something is dropped, and where to draw that. */
function findDrop(root: HTMLElement, current: LineDragging, clientY: number) {
  const line = findLineAt(root, clientY);
  if (line === undefined) return undefined;
  const rect = line.getBoundingClientRect();
  const isBelow = clientY > rect.top + rect.height / 2;
  const index = Array.prototype.indexOf.call(root.children, line);
  const before = resolveDropBefore(current.blocks, current.lines, isBelow ? index + 1 : index);
  if (before === undefined) return { before: undefined, top: undefined };
  return { before, top: measureBoundaryTop(root, before) };
}

/** Computes how much to scroll when the pointer is near the top or bottom edge of the page. */
function edgeScrollDelta(page: HTMLElement, clientY: number): number {
  const rect = page.getBoundingClientRect();
  if (clientY < rect.top + EDGE) return -SCROLL_STEP;
  if (clientY > rect.bottom - EDGE) return SCROLL_STEP;
  return 0;
}

function findGripPlace(root: HTMLElement, clientY: number): GripPlace | undefined {
  const line = findLineAt(root, clientY);
  const blockId = line?.dataset["id"];
  if (line === undefined || blockId === undefined) return undefined;
  const padding = Number.parseFloat(getComputedStyle(line).paddingTop) || 0;
  return { blockId, top: measureTop(root, line.getBoundingClientRect().top) + padding };
}

function markMoving(root: HTMLElement, lines: MovingLines | undefined): void {
  for (const line of root.querySelectorAll("[data-moving]")) line.removeAttribute("data-moving");
  if (lines === undefined) return;
  for (const line of [...root.children].slice(lines.first, lines.last + 1)) {
    line.toggleAttribute("data-moving", true);
  }
}

function beginDragging(
  event: PointerEvent,
  root: HTMLElement | null,
  writing: NoteWriting | null,
  grip: GripPlace | undefined,
): LineDragging | undefined {
  if (
    root === null ||
    !root.isContentEditable ||
    writing === null ||
    writing.isComposing ||
    event.button !== 0
  ) {
    return undefined;
  }
  const state = writing.editor.readState();
  const liveGrip = findGripPlace(root, event.clientY) ?? grip;
  if (liveGrip === undefined) return undefined;
  const lines = findMovingLines(state, liveGrip.blockId, root.contains(document.activeElement));
  if (lines === undefined) return undefined;
  event.preventDefault();
  event.currentTarget.setPointerCapture(event.pointerId);
  markMoving(root, lines);
  return {
    blocks: state.blocks,
    lines,
    before: undefined,
    hasMoved: false,
    clientY: event.clientY,
  };
}

function isSelectionInLines(
  state: ReturnType<NoteWriting["editor"]["readState"]>,
  lines: MovingLines,
): boolean {
  const selected = readSelectedLines(state);
  return selected !== undefined && selected.first >= lines.first && selected.last <= lines.last;
}

function canApplyDrop(
  root: HTMLElement | null,
  writing: NoteWriting | null,
  moved: LineDragging | undefined,
): moved is LineDragging & { readonly before: number } {
  return (
    root !== null &&
    root.isContentEditable &&
    writing !== null &&
    !writing.isComposing &&
    moved !== undefined &&
    moved.hasMoved &&
    moved.before !== undefined
  );
}

function applyDrop(
  root: HTMLElement | null,
  writing: NoteWriting | null,
  moved: LineDragging | undefined,
): void {
  if (!canApplyDrop(root, writing, moved)) return;
  const { editor } = writing!;
  const current = editor.readState();
  if (current.blocks !== moved.blocks) return;
  const targetBefore = moved.before;
  if (moveLines(current, moved.lines, targetBefore) === current) return;
  const keepScroll = !isSelectionInLines(current, moved.lines);
  const page = root!.parentElement;
  const savedScrollTop = page?.scrollTop;
  editor.edit((state) => moveLines(state, moved.lines, targetBefore));
  if (keepScroll && page !== null && savedScrollTop !== undefined) page.scrollTop = savedScrollTop;
}

function useEdgeAutoScroll(
  rootRef: RefObject<HTMLElement | null>,
  dragging: RefObject<LineDragging | undefined>,
  isDragging: boolean,
  updateDrop: (root: HTMLElement, clientY: number) => void,
) {
  const scrollFrame = useRef(0);
  const stopScroll = useCallback(() => {
    cancelAnimationFrame(scrollFrame.current);
    scrollFrame.current = 0;
  }, []);
  useEffect(() => {
    const page = isDragging ? rootRef.current?.parentElement : null;
    if (!page) return stopScroll;
    const onScroll = () => {
      const root = rootRef.current;
      const current = dragging.current;
      if (root !== null && current !== undefined) updateDrop(root, current.clientY);
    };
    page.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      stopScroll();
      page.removeEventListener("scroll", onScroll);
    };
  }, [dragging, isDragging, rootRef, stopScroll, updateDrop]);
  const driveScroll = useCallback(
    (clientY: number) => {
      const page = rootRef.current?.parentElement;
      if (!page) return;
      const delta = edgeScrollDelta(page, clientY);
      if (delta === 0) return stopScroll();
      if (scrollFrame.current !== 0) return;
      const step = () => {
        scrollFrame.current = 0;
        const root = rootRef.current;
        const container = root?.parentElement;
        const current = dragging.current;
        if (root === null || !container || current === undefined) return;
        const nextDelta = edgeScrollDelta(container, current.clientY);
        if (nextDelta === 0) return;
        container.scrollBy(0, nextDelta);
        updateDrop(root, current.clientY);
        scrollFrame.current = requestAnimationFrame(step);
      };
      page.scrollBy(0, delta);
      scrollFrame.current = requestAnimationFrame(step);
    },
    [dragging, rootRef, stopScroll, updateDrop],
  );
  return { driveScroll, stopScroll };
}

function findHoveredGrip(
  root: HTMLElement | null,
  writing: NoteWriting | null,
  clientY: number,
): GripPlace | undefined {
  const state = writing?.editor.readState();
  if (root === null || !root.isContentEditable || state === undefined) return undefined;
  const next = findGripPlace(root, clientY);
  if (next === undefined || findMovingLines(state, next.blockId) === undefined) return undefined;
  const block = state.blocks.find(({ id }) => id === next.blockId);
  return { ...next, canHaveTime: isLineWithoutTime(block) };
}

function useDragSession(
  rootRef: RefObject<HTMLElement | null>,
  writingRef: RefObject<NoteWriting | null>,
) {
  const [dropTop, setDropTop] = useState<number>();
  const [isDragging, setIsDragging] = useState(false);
  const draggingRef = useRef<LineDragging>(undefined);
  const clearVisual = useCallback((root: HTMLElement | null) => {
    draggingRef.current = undefined;
    setIsDragging(false);
    setDropTop(undefined);
    if (root !== null) markMoving(root, undefined);
  }, []);
  const updateDrop = useCallback(
    (root: HTMLElement, clientY: number) => {
      const current = draggingRef.current;
      if (current === undefined) return;
      if (writingRef.current?.editor.readState().blocks !== current.blocks)
        return clearVisual(root);
      const drop = findDrop(root, current, clientY);
      if (drop === undefined) {
        draggingRef.current = { ...current, clientY };
        return;
      }
      draggingRef.current = {
        ...current,
        before: drop.before,
        hasMoved: true,
        clientY,
      };
      setDropTop(drop.top);
    },
    [clearVisual, writingRef],
  );
  const { driveScroll, stopScroll } = useEdgeAutoScroll(
    rootRef,
    draggingRef,
    isDragging,
    updateDrop,
  );
  const stop = useCallback(() => {
    stopScroll();
    clearVisual(rootRef.current);
  }, [clearVisual, rootRef, stopScroll]);
  return { dropTop, isDragging, setIsDragging, draggingRef, updateDrop, driveScroll, stop };
}

/** Follows the mouse over a note: the grip next to the line it is on, and dragging by that grip. */
export function useLineDragging(
  rootRef: RefObject<HTMLElement | null>,
  writingRef: RefObject<NoteWriting | null>,
) {
  const [grip, setGrip] = useState<GripPlace>();
  const { dropTop, isDragging, setIsDragging, draggingRef, updateDrop, driveScroll, stop } =
    useDragSession(rootRef, writingRef);
  return {
    grip,
    dropTop,
    isDragging,
    /** Shows the grip next to the line under the mouse. */
    follow: ({ clientY }: PointerEvent) => {
      if (draggingRef.current === undefined) {
        setGrip(findHoveredGrip(rootRef.current, writingRef.current, clientY));
      }
    },
    leave: ({ pointerType }: PointerEvent) => {
      if (draggingRef.current === undefined && pointerType !== "touch") setGrip(undefined);
    },
    start: (event: PointerEvent) => {
      const started = beginDragging(event, rootRef.current, writingRef.current, grip);
      if (started === undefined) return;
      draggingRef.current = started;
      setIsDragging(true);
    },
    drag: ({ clientY }: PointerEvent) => {
      const root = rootRef.current;
      if (root === null || draggingRef.current === undefined) return;
      driveScroll(clientY);
      updateDrop(root, clientY);
    },
    drop: () => {
      const moved = draggingRef.current;
      stop();
      setGrip(undefined);
      applyDrop(rootRef.current, writingRef.current, moved);
    },
    cancel: stop,
  };
}
