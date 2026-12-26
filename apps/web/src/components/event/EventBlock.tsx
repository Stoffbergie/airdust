import { type KeyboardEvent, type PointerEvent, useRef } from "react";

import type { createMinuteScale, MinuteSpan } from "../../lib/event/dayPanel.ts";
import { formatMinute } from "../../lib/event/formTimes.ts";

const STEP = 15;
const DAY_MINUTES = 24 * 60;
const SMALL_MINUTES = 50;
const GRIP_PX = 10;
const ARROW_STEPS: Readonly<Record<string, number>> = { ArrowUp: -STEP, ArrowDown: STEP };

interface Drag {
  readonly fromY: number;
  readonly isResize: boolean;
  readonly start: MinuteSpan;
}

function moveSpan(span: MinuteSpan, by: number): MinuteSpan {
  const length = span.to - span.from;
  const maxFrom =
    span.to > DAY_MINUTES
      ? Math.max(span.from, DAY_MINUTES - STEP)
      : Math.max(0, DAY_MINUTES - length);
  const from = Math.max(0, Math.min(maxFrom, span.from + by));
  return { from, to: from + length };
}

function resizeSpan(span: MinuteSpan, by: number): MinuteSpan {
  const minEnd = Math.min(span.to, span.from + STEP);
  const limit = span.to > DAY_MINUTES ? span.to + DAY_MINUTES : DAY_MINUTES;
  return { from: span.from, to: Math.max(minEnd, Math.min(limit, span.to + by)) };
}

function isLightHex(color: string): boolean {
  const hex = color.trim().replace(/^#/, "");
  if (hex.length !== 6 && hex.length !== 3) return false;
  const full = hex.length === 3 ? hex.replaceAll(/(.)/g, "$1$1") : hex;
  const [r = 0, g = 0, b = 0] = [0, 2, 4].map((offset) => {
    const channel = parseInt(full.slice(offset, offset + 2), 16) / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.183;
}

/** The event itself in the day. It is dragged to another time, and made longer at its lower edge. */
export function EventBlock(props: {
  readonly title: string;
  readonly color: string;
  /** The part of it that is on this day. */
  readonly span: MinuteSpan;
  /** When it ends, which can be on a later day. */
  readonly endMinute: number;
  readonly isAllDay: boolean;
  /** Room at the right for the lanes of other people. */
  readonly lanesWidth: number;
  readonly shown: MinuteSpan;
  readonly scale: ReturnType<typeof createMinuteScale>;
  readonly onDragging: (isDragging: boolean) => void;
  readonly onMove: (span: MinuteSpan, isResize: boolean) => void;
}) {
  const { title, span, isAllDay, shown, scale, onMove } = props;
  const dragRef = useRef<Drag>(undefined);
  const realSpan = { from: span.from, to: props.endMinute };
  const time = `${formatMinute(span.from)} – ${formatMinute(props.endMinute)}`;
  const isSmall = span.to - span.from < SMALL_MINUTES;
  const isLight = isLightHex(props.color);

  const change = (next: MinuteSpan, isResize: boolean) => {
    if (next.from !== realSpan.from || next.to !== realSpan.to) onMove(next, isResize);
  };
  const start = (event: PointerEvent<HTMLDivElement>) => {
    if (isAllDay || event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    const isResize = event.clientY > event.currentTarget.getBoundingClientRect().bottom - GRIP_PX;
    dragRef.current = { fromY: event.clientY, isResize, start: realSpan };
    props.onDragging(true);
  };
  const follow = (event: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    const panel = event.currentTarget.parentElement;
    if (drag === undefined || panel === null) return;
    const minutes = scale.toMinutes(event.clientY - drag.fromY, panel.clientHeight);
    const by = Math.round(minutes / STEP) * STEP;
    change((drag.isResize ? resizeSpan : moveSpan)(drag.start, by), drag.isResize);
  };
  const stop = () => {
    dragRef.current = undefined;
    props.onDragging(false);
  };
  const step = (event: KeyboardEvent) => {
    const by = ARROW_STEPS[event.key];
    if (by === undefined || isAllDay) return;
    event.preventDefault();
    const next = event.shiftKey ? resizeSpan(realSpan, by) : moveSpan(realSpan, by);
    change(next, event.shiftKey);
  };

  return (
    <div
      role="slider"
      tabIndex={0}
      aria-label="Move the event"
      aria-orientation="vertical"
      aria-valuemin={shown.from}
      aria-valuemax={shown.to}
      aria-valuenow={span.from}
      aria-valuetext={isAllDay ? "All day" : time}
      onPointerDown={start}
      onPointerMove={follow}
      onPointerUp={stop}
      onPointerCancel={stop}
      onKeyDown={step}
      style={{
        background: props.color,
        top: isAllDay ? 0 : scale.toTop(span.from),
        height: isAllDay ? 26 : scale.toHeight(span),
        right: isAllDay ? props.lanesWidth + 6 : 0,
        boxShadow: `0 8px 20px -8px color-mix(in oklab, ${props.color} 80%, black)`,
      }}
      className={`absolute left-[58px] z-[3] min-h-6 touch-none overflow-hidden rounded-[9px] px-2.5 text-[12.5px] leading-4 font-semibold select-none ${
        isLight ? "text-[var(--event-ink-on-light)]" : "text-white"
      } ${isSmall || isAllDay ? "py-[3px]" : "py-[5px]"} ${
        isAllDay ? "" : "cursor-grab active:cursor-grabbing"
      }`}
    >
      <span className="block truncate">{title}</span>
      {!isSmall && !isAllDay && (
        <span className="block text-[12px] font-medium tabular-nums">{time}</span>
      )}
      {!isAllDay && (
        <span
          aria-hidden="true"
          className="absolute inset-x-0 bottom-0 flex h-2.5 cursor-ns-resize items-end justify-center pb-[3px]"
        >
          {!isSmall && (
            <span
              className={`h-[3px] w-[22px] rounded-[2px] ${isLight ? "bg-[var(--event-ink-on-light)]/45" : "bg-white/75"}`}
            />
          )}
        </span>
      )}
    </div>
  );
}
