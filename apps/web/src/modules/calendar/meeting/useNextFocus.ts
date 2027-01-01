import { type FocusEvent, type RefObject, useEffect, useRef, useState } from "react";

const LINE_BUTTON = '[data-day-line] span:has(> [role="status"]) + button';
const MOVED_BLOCK = '[role="slider"]';
const QUESTION = "[data-day-line] textarea";

const PLACES = {
  line: [LINE_BUTTON, MOVED_BLOCK],
  strip: [MOVED_BLOCK, LINE_BUTTON],
  question: [QUESTION, LINE_BUTTON, MOVED_BLOCK],
} as const;

type Place = keyof typeof PLACES;

function focusPlace(day: HTMLElement, place: Place): void {
  for (const selector of PLACES[place]) {
    const next = day.querySelector<HTMLElement>(selector);
    if (next !== null) {
      next.focus();
      return;
    }
  }
  day.focus();
}

function isFocusLost(): boolean {
  return document.activeElement === null || document.activeElement === document.body;
}

/**
 * Keeps the keyboard in the day of a meeting when a step takes away the button that was pressed.
 * Focus goes to the place that was asked for once the step is on screen, unless it is elsewhere by
 * then. When something goes away by itself while it has the focus, the strip gets it.
 */
export function useNextFocus(dayRef: RefObject<HTMLElement | null>) {
  const [goal, setGoal] = useState<{ readonly place: Place } | undefined>();
  const focusedRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const day = dayRef.current;
    if (goal === undefined || day === null) return;
    if (isFocusLost() || day.contains(document.activeElement)) focusPlace(day, goal.place);
  }, [dayRef, goal]);
  useEffect(() => {
    const day = dayRef.current;
    if (day === null || focusedRef.current?.isConnected !== false) return;
    focusedRef.current = null;
    if (isFocusLost()) focusPlace(day, "strip");
  });
  return {
    moveFocus: (place: Place) => setGoal({ place }),
    focusHandlers: {
      onFocus: (event: FocusEvent<HTMLElement>) => {
        focusedRef.current = event.target;
      },
      onBlur: () => {
        focusedRef.current = null;
      },
    },
  };
}
