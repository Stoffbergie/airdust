import { type KeyboardEvent, type PointerEvent, useRef, useState } from "react";

const STEP_HOURS = 0.25;

interface MovedBlockOptions {
  readonly startHour: number;
  /** Where Escape takes it back to. */
  readonly homeHour: number;
  /** The earliest and latest hour the block can start at. */
  readonly earliest: number;
  readonly latest: number;
  /** How many hours the whole width of the strip stands for. */
  readonly spanHours: number;
  readonly onMove: ((startHour: number) => void) | undefined;
}

function toStep(hour: number): number {
  return Math.round(hour / STEP_HOURS) * STEP_HOURS;
}

/** Moves a block along a strip of the day in quarters, with the pointer or the arrow keys. */
export function useMovedBlock(options: MovedBlockOptions) {
  const { startHour, homeHour, earliest, latest, spanHours, onMove } = options;
  const grip = useRef<{ readonly x: number; readonly startHour: number } | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const moveTo = (hour: number) => {
    const next = Math.min(latest, Math.max(earliest, toStep(hour)));
    if (next !== startHour) onMove?.(next);
  };
  const letGo = () => {
    grip.current = null;
    setIsDragging(false);
  };

  return {
    isDragging,
    handlers: {
      onPointerDown: (event: PointerEvent<HTMLElement>) => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        grip.current = { x: event.clientX, startHour };
      },
      onPointerMove: (event: PointerEvent<HTMLElement>) => {
        const strip = event.currentTarget.parentElement;
        if (grip.current === null || strip === null) return;
        setIsDragging(true);
        const hours = ((event.clientX - grip.current.x) / strip.clientWidth) * spanHours;
        moveTo(grip.current.startHour + hours);
      },
      onPointerUp: letGo,
      onPointerCancel: letGo,
      onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
        if (event.key === "Escape" && startHour !== homeHour) {
          event.preventDefault();
          event.stopPropagation();
          onMove?.(homeHour);
        }
        const step = { ArrowLeft: -STEP_HOURS, ArrowRight: STEP_HOURS }[event.key];
        if (step === undefined) return;
        event.preventDefault();
        const next = Math.min(latest, Math.max(earliest, toStep(startHour + step)));
        if (step > 0 ? next > startHour : next < startHour) onMove?.(next);
      },
    },
  };
}
