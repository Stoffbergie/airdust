import { type RefObject, useEffect, useState } from "react";

const LINE_BUTTON = "[data-day-line] button";
const MOVED_BLOCK = '[role="slider"]';

const PLACES = {
  line: [LINE_BUTTON, MOVED_BLOCK],
  strip: [MOVED_BLOCK, LINE_BUTTON],
} as const;

/**
 * Keeps the keyboard in the day of a meeting when a step takes away the button that was pressed.
 * Focus goes to the line or to the strip once the step is on screen, unless it is elsewhere by
 * then.
 */
export function useNextFocus(dayRef: RefObject<HTMLElement | null>) {
  const [goal, setGoal] = useState<{ readonly place: keyof typeof PLACES } | undefined>();
  useEffect(() => {
    const day = dayRef.current;
    if (goal === undefined || day === null) return;
    const focused = document.activeElement;
    if (focused !== null && focused !== document.body && !day.contains(focused)) return;
    const [first, second] = PLACES[goal.place];
    const next = day.querySelector<HTMLElement>(first) ?? day.querySelector<HTMLElement>(second);
    (next ?? day).focus();
  }, [dayRef, goal]);
  return (place: keyof typeof PLACES) => setGoal({ place });
}
