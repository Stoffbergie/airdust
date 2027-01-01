import {
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { shiftTimes, useOpenEvent } from "../event/openEvent.ts";
import { addDays, toDateKey } from "../times/calendarDates.ts";
import type { EventSpan } from "./calendarEventTimes.ts";

const KEY_STEPS: Readonly<Record<string, { readonly days: number; readonly minutes: number }>> = {
  ArrowUp: { days: 0, minutes: -15 },
  ArrowDown: { days: 0, minutes: 15 },
  ArrowLeft: { days: -1, minutes: 0 },
  ArrowRight: { days: 1, minutes: 0 },
};

interface DragGrid {
  /** The days next to each other in the calendar. */
  readonly dateKeys: ReadonlyArray<string>;
  readonly hourHeight: number;
  readonly useUtc: boolean;
}

/** What the block of the open event needs so it can be dragged. */
export interface BlockGrip {
  readonly eventId: string;
  readonly isDragging: boolean;
  readonly onPointerDown: (event: PointerEvent<HTMLElement>) => void;
  readonly onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
}

/** Follows the pointer on the whole window, as the block can end up in the column of another day. */
export function followPointer(
  pointerId: number,
  onFollow: (event: globalThis.PointerEvent) => void,
  onEnd: (isUndone: boolean) => void,
) {
  const controller = new AbortController();
  const { signal } = controller;
  const end = (isUndone: boolean) => {
    controller.abort();
    onEnd(isUndone);
  };
  window.addEventListener(
    "pointermove",
    (moved) => {
      if (moved.pointerId === pointerId) onFollow(moved);
    },
    { signal },
  );
  window.addEventListener(
    "pointerup",
    (up) => {
      if (up.pointerId === pointerId) end(false);
    },
    { signal },
  );
  window.addEventListener(
    "pointercancel",
    (cancelled) => {
      if (cancelled.pointerId === pointerId) end(true);
    },
    { signal },
  );
  window.addEventListener(
    "keydown",
    (event) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      end(true);
    },
    { signal, capture: true },
  );
  return controller;
}

interface Drag {
  readonly columns: HTMLElement;
  readonly grid: DragGrid;
  readonly times: EventSpan;
  readonly onMove: (times: EventSpan) => void;
  readonly onEnd: () => void;
}

/** Moves the event along with the pointer until it is let go. Escape puts it back. */
function startDrag(event: PointerEvent, { columns, grid, times, onMove, onEnd }: Drag) {
  const { dateKeys, hourHeight, useUtc } = grid;
  const readPlace = ({ clientX, clientY }: { clientX: number; clientY: number }) => {
    const box = columns.getBoundingClientRect();
    const column = Math.floor(((clientX - box.left) / box.width) * dateKeys.length);
    return {
      column: Math.min(dateKeys.length - 1, Math.max(0, column)),
      minute: ((clientY - box.top) / hourHeight) * 60,
    };
  };
  const from = readPlace(event);
  let last = times;
  const move = (next: EventSpan) => {
    if (next.startAt !== last.startAt) onMove(next);
    last = next;
  };
  return followPointer(
    event.pointerId,
    (moved) => {
      const to = readPlace(moved);
      const by = { days: to.column - from.column, minutes: to.minute - from.minute };
      move(shiftTimes(times, by, useUtc));
    },
    (isUndone) => {
      onEnd();
      if (isUndone) move(times);
    },
  );
}

/** Puts the focus back on the block, which is a new one once it is in another column. */
function useKeptFocus(columnsRef: RefObject<HTMLDivElement | null>, startAt: number | undefined) {
  const movedToRef = useRef<{ readonly startAt: number; readonly dateKey: string }>(undefined);
  useLayoutEffect(() => {
    const moved = movedToRef.current;
    if (moved === undefined || moved.startAt !== startAt) return;
    movedToRef.current = undefined;
    const block =
      columnsRef.current?.querySelector<HTMLElement>(`[data-open-event="${moved.dateKey}"]`) ??
      columnsRef.current?.querySelector<HTMLElement>("[data-open-event]");
    block?.focus();
    block?.scrollIntoView?.({ block: "nearest" });
  });
  return movedToRef;
}

function useLatest<T>(value: T): RefObject<T> {
  const ref = useRef(value);
  useLayoutEffect(() => {
    ref.current = value;
  });
  return ref;
}

function moveByKey(
  event: KeyboardEvent<HTMLElement>,
  options: {
    readonly times: EventSpan;
    readonly dateKeys: ReadonlyArray<string>;
    readonly useUtc: boolean;
    readonly movedToRef: RefObject<
      { readonly startAt: number; readonly dateKey: string } | undefined
    >;
    readonly onMove: (times: EventSpan) => void;
  },
): void {
  const by = KEY_STEPS[event.key];
  if (by === undefined) return;
  event.preventDefault();
  const { times, dateKeys, useUtc } = options;
  const next = shiftTimes(times, by, useUtc);
  const nextStartKey = toDateKey(next.startAt, useUtc);
  const nextEndKey = toDateKey(Math.max(next.startAt, next.endAt - 1), useUtc);
  const isShown = by.days === 0 || dateKeys.includes(nextStartKey) || dateKeys.includes(nextEndKey);
  if (next.startAt === times.startAt || !isShown) return;
  const fromDateKey = event.currentTarget.getAttribute("data-open-event") ?? nextStartKey;
  options.movedToRef.current = { startAt: next.startAt, dateKey: addDays(fromDateKey, by.days) };
  options.onMove(next);
}

/** Lets the open event be dragged to another time or day. Its panel then holds the change. */
export function useOpenEventDrag(grid: DragGrid) {
  const { dateKeys, useUtc } = grid;
  const open = useOpenEvent();
  const columnsRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<AbortController>(undefined);
  const [isDragging, setIsDragging] = useState(false);
  const openEventId = open?.event.id;
  const onMove = open?.onMove;
  const canMove = onMove !== undefined;
  const onMoveRef = useLatest(onMove);
  const times = open?.pickedTimes ?? open?.event;
  const movedToRef = useKeptFocus(columnsRef, times?.startAt);

  useEffect(() => {
    if (openEventId === undefined || !canMove) {
      dragRef.current?.abort();
      dragRef.current = undefined;
    }
    return () => {
      dragRef.current?.abort();
      dragRef.current = undefined;
      setIsDragging(false);
    };
  }, [openEventId, canMove]);

  if (open === undefined || times === undefined || onMove === undefined)
    return { columnsRef, grip: undefined };

  const grip: BlockGrip = {
    eventId: open.event.id,
    isDragging,
    onPointerDown: (event) => {
      const columns = columnsRef.current;
      if (columns === null || event.button !== 0) return;
      dragRef.current?.abort();
      setIsDragging(true);
      const onEnd = () => {
        dragRef.current = undefined;
        setIsDragging(false);
      };
      dragRef.current = startDrag(event, {
        columns,
        grid,
        times,
        onMove: (next) => onMoveRef.current?.(next),
        onEnd,
      });
    },
    onKeyDown: (event) => moveByKey(event, { times, dateKeys, useUtc, movedToRef, onMove }),
  };
  return { columnsRef, grip };
}
