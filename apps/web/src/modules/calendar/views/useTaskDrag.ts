import { type PointerEvent, useEffect, useRef, useState } from "react";

import { useSteadyCallback } from "../../../ui/behaviour/useSteadyCallback.ts";
import type { ReminderSummaryView } from "../../../workspace/workspaceTypes.ts";
import type { ShownClock } from "../../reminders/reminderLabels.ts";
import { resolveSlotTimestamp } from "../../reminders/useReminderDay.ts";
import { followPointer } from "./useOpenEventDrag.ts";

/** A hand that slips this little is still pressing, not dragging. */
const DRAG_START_PX = 4;
const STEP_MINUTES = 15;
const LAST_START_MINUTE = 24 * 60 - STEP_MINUTES;

/** A task in the hand, with the time it would get where it is now. */
export interface TaskDrag {
  readonly reminder: ReminderSummaryView;
  readonly dueAt: number | undefined;
}

interface Point {
  readonly clientX: number;
  readonly clientY: number;
}

function isInside({ clientX, clientY }: Point, box: DOMRect): boolean {
  return clientX >= box.left && clientX < box.right && clientY >= box.top && clientY < box.bottom;
}

/** The time in the calendar under the pointer, or nothing beside it and at times that have passed. */
function findTimeAt(point: Point, grabbedPx: number, clock: ShownClock): number | undefined {
  const columns = document.querySelector<HTMLElement>("[data-day-columns]");
  const scroller = columns?.closest<HTMLElement>("[data-calendar-scroller]");
  if (columns === null || scroller === null || scroller === undefined) return undefined;
  if (!isInside(point, scroller.getBoundingClientRect())) return undefined;
  const box = columns.getBoundingClientRect();
  const dateKeys = columns.dataset.dayColumns?.split(" ") ?? [];
  const dateKey = dateKeys[Math.floor(((point.clientX - box.left) / box.width) * dateKeys.length)];
  if (dateKey === undefined) return undefined;
  const pointed = ((point.clientY - grabbedPx - box.top) / Number(columns.dataset.hourHeight)) * 60;
  const minute = Math.round(pointed / STEP_MINUTES) * STEP_MINUTES;
  return resolveSlotTimestamp(dateKey, Math.min(LAST_START_MINUTE, Math.max(0, minute)), clock);
}

/** Keeps the click that ends a drag from opening what was dragged. */
function swallowNextClick(): void {
  const controller = new AbortController();
  window.addEventListener(
    "click",
    (event) => {
      event.preventDefault();
      event.stopPropagation();
    },
    { capture: true, once: true, signal: controller.signal },
  );
  requestAnimationFrame(() => controller.abort());
}

/** Whether a press is for something else than the task itself: its tick box, or a panel over it. */
function isForAnother({ target, currentTarget }: PointerEvent<HTMLElement>): boolean {
  if (!(target instanceof Element)) return false;
  return !currentTarget.contains(target) || target.closest("[role=checkbox]") !== null;
}

/** Lets a task be dragged into the calendar, or to another time in it. Escape puts it back. */
export function useTaskDrag(
  clock: ShownClock,
  onDrop: (reminder: ReminderSummaryView, dueAt: number) => void,
) {
  const [drag, setDrag] = useState<TaskDrag>();
  const followingRef = useRef<AbortController>(undefined);
  const drop = useSteadyCallback(onDrop);
  useEffect(() => () => followingRef.current?.abort(), []);

  const grab = (event: PointerEvent<HTMLElement>, reminder: ReminderSummaryView) => {
    if (isForAnother(event) || event.button !== 0 || reminder.completed) return;
    const from = { clientX: event.clientX, clientY: event.clientY };
    const isBlock = event.currentTarget.closest("[data-day-columns]") !== null;
    const grabbedPx = isBlock ? event.clientY - event.currentTarget.getBoundingClientRect().top : 0;
    let dragged: TaskDrag | undefined;
    let pointer: Point = from;
    followingRef.current?.abort();
    followingRef.current = followPointer(
      event.pointerId,
      (moved) => {
        pointer = moved;
        const distance = Math.hypot(moved.clientX - from.clientX, moved.clientY - from.clientY);
        if (dragged === undefined && distance < DRAG_START_PX) return;
        const dueAt = findTimeAt(moved, grabbedPx, clock);
        if (dragged !== undefined && dragged.dueAt === dueAt) return;
        dragged = { reminder, dueAt };
        setDrag(dragged);
      },
      (isUndone) => {
        setDrag(undefined);
        if (dragged === undefined) return;
        swallowNextClick();
        const dueAt = isUndone ? undefined : findTimeAt(pointer, grabbedPx, clock);
        if (dueAt === undefined) return;
        if (dueAt !== reminder.dueAt || reminder.isAllDay) drop(reminder, dueAt);
      },
    );
  };
  return { drag, grab };
}
