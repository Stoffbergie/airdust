import { type RefObject, useLayoutEffect, useRef } from "react";

import { isMotionReduced, MOVE_EASING } from "../../../ui/behaviour/motion.ts";

const MOVE: KeyframeAnimationOptions = { duration: 190, easing: MOVE_EASING };

/**
 * Glides what was on screen up to where it stands after the timeline scrolled by `scrolledBy`. It
 * never starts lower than the new message, which would make the timeline longer while it moves.
 */
function glideUp(viewport: HTMLElement, content: Element, scrolledBy: number): void {
  const parts = [...content.children];
  const writtenHeight = parts.at(-1)?.getBoundingClientRect().height ?? 0;
  const distance = Math.min(scrolledBy, writtenHeight);
  if (distance <= 0 || isMotionReduced()) return;
  const { top, bottom } = viewport.getBoundingClientRect();
  const wasOnScreen = (part: Element) => {
    const box = part.getBoundingClientRect();
    return box.bottom + distance > top && box.top < bottom;
  };
  const start = `translateY(${String(distance)}px)`;
  for (const part of parts.slice(0, -1).filter(wasOnScreen)) {
    part.animate([{ transform: start }, { transform: "none" }], MOVE);
  }
}

/** Scrolls to a message that was just written, while the ones above it glide up to make room. */
export function useRoomForWritten(options: {
  readonly viewportRef: RefObject<HTMLElement | null>;
  readonly contentRef: RefObject<HTMLElement | null>;
  readonly justWrittenId: string;
  /** Scrolls to the newest message, which is the one just written. */
  readonly showNewest: () => void;
}): void {
  const { viewportRef, contentRef, justWrittenId, showNewest } = options;
  const shownId = useRef(justWrittenId);
  useLayoutEffect(() => {
    const isNew = justWrittenId !== "" && justWrittenId !== shownId.current;
    shownId.current = justWrittenId;
    const viewport = viewportRef.current;
    const content = contentRef.current;
    if (!isNew || viewport === null || content === null) return;
    const scrolledFrom = viewport.scrollTop;
    showNewest();
    glideUp(viewport, content, viewport.scrollTop - scrolledFrom);
  }, [viewportRef, contentRef, justWrittenId, showNewest]);
}
