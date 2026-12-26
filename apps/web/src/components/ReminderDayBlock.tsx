import { GripVertical } from "lucide-react";
import {
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { formatHourOfDay } from "../lib/meetingTimes.ts";
import { REMINDER_MINUTES } from "../lib/reminderDay.ts";
import type { ReminderDayState } from "../lib/useReminderDay.ts";

const KEY_DIRECTIONS: Readonly<Record<string, 1 | -1>> = {
  ArrowUp: -1,
  ArrowLeft: -1,
  ArrowDown: 1,
  ArrowRight: 1,
};

/** A hand that slips this little is still pressing, not dragging. */
const DRAG_START_PX = 4;

/** The minute of the day at a height on screen, for the element that shows the hours. */
export function readMinuteAt(
  hours: Element | null,
  clientY: number,
  { from, to }: ReminderDayState["range"],
): number {
  const { top = 0, height = 1 } = hours?.getBoundingClientRect() ?? {};
  return from + ((clientY - top) / height) * (to - from);
}

/** Scrolls the hours to where the reminder is, also while it still moves there. */
function useShownPlace(
  block: RefObject<HTMLDivElement | null>,
  {
    minute,
    from,
    to,
    shouldFocusRef,
  }: {
    minute: number;
    from: number;
    to: number;
    shouldFocusRef?: RefObject<boolean> | undefined;
  },
): void {
  useLayoutEffect(() => {
    if (shouldFocusRef?.current === true) {
      shouldFocusRef.current = false;
      block.current?.focus();
    }
    const hours = block.current?.parentElement;
    const scroller = hours?.parentElement;
    if (hours === null || hours === undefined || scroller === null || scroller === undefined) {
      return;
    }
    const pixelsPerMinute = hours.clientHeight / (to - from);
    const top = hours.offsetTop + (minute - from) * pixelsPerMinute;
    const lowest = top + REMINDER_MINUTES * pixelsPerMinute - scroller.clientHeight;
    if (top < scroller.scrollTop) scroller.scrollTo({ top });
    else if (lowest > scroller.scrollTop) scroller.scrollTo({ top: lowest });
  }, [block, minute, from, to, shouldFocusRef]);
}

interface ReminderDayBlockProps {
  readonly title: string;
  readonly minute: number;
  readonly day: ReminderDayState;
  readonly shouldFocusRef?: RefObject<boolean> | undefined;
}

/** The open reminder on the day, to drag to a free time or move with the arrow keys. */
export function ReminderDayBlock(props: ReminderDayBlockProps) {
  const { title, day, shouldFocusRef } = props;
  const { range, isDone } = day;
  const [draggedTo, setDraggedTo] = useState<number>();
  const grabbed = useRef<{ readonly clientY: number; readonly minute: number }>(undefined);
  const block = useRef<HTMLDivElement>(null);
  useShownPlace(block, { minute: props.minute, from: range.from, to: range.to, shouldFocusRef });
  const minute = draggedTo ?? props.minute;
  const time = formatHourOfDay(minute / 60);

  const grab = (event: PointerEvent<HTMLDivElement>) => {
    if (isDone || event.button !== 0) return;
    const { currentTarget, pointerId, clientY } = event;
    currentTarget.setPointerCapture(pointerId);
    const pressed = readMinuteAt(currentTarget.parentElement, clientY, range);
    grabbed.current = { clientY, minute: pressed - minute };
  };
  const findPlace = ({ currentTarget, clientY }: PointerEvent<HTMLDivElement>) => {
    const start = grabbed.current;
    if (start === undefined) return undefined;
    if (Math.abs(clientY - start.clientY) < DRAG_START_PX) return props.minute;
    const pointed = readMinuteAt(currentTarget.parentElement, clientY, range);
    return day.findFree(pointed - start.minute);
  };
  const drag = (event: PointerEvent<HTMLDivElement>) => {
    const place = findPlace(event);
    if (place !== undefined && place !== minute) setDraggedTo(place);
  };
  const letGo = () => {
    grabbed.current = undefined;
    setDraggedTo(undefined);
  };
  const drop = (event: PointerEvent<HTMLDivElement>) => {
    const place = findPlace(event);
    letGo();
    if (place !== undefined && place !== props.minute) day.goToMinute(place);
  };
  const press = (event: KeyboardEvent) => {
    if (grabbed.current !== undefined) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      letGo();
      return;
    }
    const direction = KEY_DIRECTIONS[event.key];
    if (
      isDone ||
      direction === undefined ||
      event.metaKey ||
      event.ctrlKey ||
      event.altKey ||
      event.shiftKey
    ) {
      return;
    }
    event.preventDefault();
    day.goByStep(direction);
  };

  const look = isDone
    ? "bg-[color-mix(in_oklab,var(--ink)_9%,var(--sheet-canvas))] text-ink-secondary"
    : "bg-accent text-accent-fg";
  const motion =
    draggedTo === undefined
      ? "cursor-grab shadow-[0_8px_20px_-10px_rgb(0_0_0/0.5)] transition-transform duration-[220ms] ease-[cubic-bezier(.2,.8,.2,1)]"
      : "cursor-grabbing shadow-[0_14px_28px_-10px_rgb(0_0_0/0.55)]";
  return (
    <div
      ref={block}
      role="slider"
      tabIndex={isDone ? -1 : 0}
      aria-label={title}
      aria-orientation="vertical"
      aria-valuemin={range.from}
      aria-valuemax={range.to}
      aria-valuenow={minute}
      aria-valuetext={time}
      aria-disabled={isDone}
      onPointerDown={grab}
      onPointerMove={drag}
      onPointerUp={drop}
      onPointerCancel={letGo}
      onKeyDown={press}
      style={{
        height: `${String((REMINDER_MINUTES / (range.to - range.from)) * 100)}%`,
        transform: `translateY(${String(((minute - range.from) / REMINDER_MINUTES) * 100)}%)`,
      }}
      className={`absolute top-0 right-0 left-[62px] z-[3] flex touch-none items-center gap-2 rounded-[9px] px-2.5 text-[12.5px] font-semibold whitespace-nowrap select-none ${look} ${isDone ? "" : motion}`}
    >
      <time className="shrink-0 tabular-nums">{time}</time>
      <span className={`truncate ${isDone ? "line-through" : ""}`}>{title}</span>
      {!isDone && (
        <GripVertical size={13} aria-hidden="true" className="ml-auto shrink-0 opacity-60" />
      )}
    </div>
  );
}
