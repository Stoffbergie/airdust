import { type KeyboardEvent, type PointerEvent, useRef, useState } from "react";

import {
  PANE_SIZES,
  type PaneId,
  resetPaneWidth,
  setPaneWidth,
  storePaneWidth,
} from "../../lib/paneWidths.ts";

const STEP_PX = 24;

interface Grip {
  readonly x: number;
  readonly width: number;
  /** The width it was dragged to, once it moved. */
  readonly chosen?: number;
}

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
  const { least, most } = PANE_SIZES[pane];
  const dividerRef = useRef<HTMLDivElement>(null);
  const grip = useRef<Grip | null>(null);
  const [width, setWidth] = useState<number>();
  const direction = edge === "right" ? 1 : -1;

  const measure = () => dividerRef.current?.parentElement?.offsetWidth ?? least;
  /** Remembers what the window had room for, or the choice itself when the pane was just closed. */
  const keep = (chosen: number) => {
    const next = Math.min(chosen, measure() || chosen);
    storePaneWidth(pane, next);
    setWidth(next);
  };
  const letGo = () => {
    const chosen = grip.current?.chosen;
    grip.current = null;
    if (chosen !== undefined) keep(chosen);
  };
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    grip.current = { x: event.clientX, width: measure() };
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const { current } = grip;
    if (current === null || (event.clientX === current.x && current.chosen === undefined)) return;
    const isPaneClosed = event.currentTarget.closest("[inert]") !== null;
    if (isPaneClosed) {
      event.currentTarget.releasePointerCapture(event.pointerId);
      return;
    }
    const next = current.width + direction * (event.clientX - current.x);
    grip.current = { ...current, chosen: setPaneWidth(pane, next) };
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const next = {
      ArrowLeft: measure() - direction * STEP_PX,
      ArrowRight: measure() + direction * STEP_PX,
      Home: least,
      End: most,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    keep(setPaneWidth(pane, next));
  };
  return (
    <div
      ref={dividerRef}
      role="separator"
      tabIndex={0}
      aria-orientation="vertical"
      aria-label={props.label}
      aria-valuemin={least}
      aria-valuemax={most}
      aria-valuenow={width ?? least}
      onFocus={() => setWidth(measure())}
      onMouseDown={(event) => event.preventDefault()}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onLostPointerCapture={letGo}
      onDoubleClick={() => {
        resetPaneWidth(pane);
        setWidth(measure());
      }}
      onKeyDown={onKeyDown}
      className={`airdust-no-drag group pointer-events-auto absolute inset-y-0 z-10 w-2 cursor-col-resize touch-none select-none focus-visible:outline-none ${
        edge === "right" ? "right-0 translate-x-1/2" : "left-0 -translate-x-1/2"
      } ${className}`}
    >
      <div className="mx-auto h-full w-[2px] transition-colors group-hover:bg-hairline-strong group-focus-visible:bg-accent group-active:bg-hairline-strong" />
    </div>
  );
}
