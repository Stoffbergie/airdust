import { type KeyboardEvent, type PointerEvent, useEffect, useRef, useState } from "react";

import {
  choosePaneWidth,
  measurePaneLimits,
  PANE_SIZES,
  type PaneId,
  type PaneLimits,
  resetPaneWidth,
} from "../window/paneWidths.ts";

const STEP_PX = 24;

/**
 * The edge of a pane, to drag or to move with the arrow keys. A double click brings back the usual
 * width. Put it last in the pane, after any top bar it crosses.
 */
export function PaneDivider(props: {
  readonly pane: PaneId;
  readonly label: string;
  /** The side of the pane it is on. */
  readonly edge: "left" | "right";
  readonly className?: string;
}) {
  const { pane, edge, className = "" } = props;
  const dividerRef = useRef<HTMLDivElement>(null);
  const grip = useRef<{ readonly x: number; readonly width: number } | null>(null);
  const [limits, setLimits] = useState<PaneLimits>(PANE_SIZES[pane]);
  const [width, setWidth] = useState(limits.least);
  const direction = edge === "right" ? 1 : -1;

  useEffect(() => {
    const element = dividerRef.current?.parentElement;
    if (!element) return undefined;
    const sizes = new ResizeObserver(() => setWidth(element.offsetWidth));
    sizes.observe(element);
    return () => sizes.disconnect();
  }, []);

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    const element = event.currentTarget.parentElement;
    if (event.button !== 0 || element === null) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    setLimits(measurePaneLimits(pane, element));
    grip.current = { x: event.clientX, width: element.offsetWidth };
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const element = event.currentTarget.parentElement;
    if (grip.current === null || element === null) return;
    const isPaneClosed = element.closest("[inert]") !== null;
    const next = grip.current.width + direction * (event.clientX - grip.current.x);
    if (isPaneClosed) event.currentTarget.releasePointerCapture(event.pointerId);
    else choosePaneWidth(pane, next, limits, element);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const element = event.currentTarget.parentElement;
    if (element === null) return;
    const now = measurePaneLimits(pane, element);
    const next = {
      ArrowLeft: element.offsetWidth - direction * STEP_PX,
      ArrowRight: element.offsetWidth + direction * STEP_PX,
      Home: now.least,
      End: now.most,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    setLimits(now);
    choosePaneWidth(pane, next, now, element);
  };
  return (
    <div
      ref={dividerRef}
      role="separator"
      // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- the arrow keys move it
      tabIndex={0}
      aria-orientation="vertical"
      aria-label={props.label}
      aria-valuemin={Math.min(limits.least, width)}
      aria-valuemax={Math.max(limits.most, width)}
      aria-valuenow={width}
      onFocus={(event) => {
        const element = event.currentTarget.parentElement;
        if (element !== null) setLimits(measurePaneLimits(pane, element));
      }}
      onMouseDown={(event) => event.preventDefault()}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onLostPointerCapture={() => {
        grip.current = null;
      }}
      onDoubleClick={() => resetPaneWidth(pane)}
      onKeyDown={onKeyDown}
      className={`airdust-no-drag group pointer-events-auto absolute inset-y-0 z-10 w-2 cursor-col-resize touch-none select-none focus-visible:outline-none ${
        edge === "right" ? "right-0 translate-x-1/2" : "left-0 -translate-x-1/2"
      } ${className}`}
    >
      <div className="mx-auto h-full w-[2px] transition-colors group-hover:bg-hairline-strong group-focus-visible:bg-accent group-active:bg-hairline-strong" />
    </div>
  );
}
