const REDUCED_MOTION = matchMedia("(prefers-reduced-motion: reduce)");

/** The site shows other words on a phone; the styles use this same question. */
export const TOUCH_ONLY = "(pointer: coarse)";

/** Browsers may report an element that is fully on screen as a hair less than that. */
const ROUNDING = 0.01;

/** Two clicks closer together than this are one double click. */
export const DOUBLE_CLICK_MS = 170;

export function isStill(): boolean {
  return REDUCED_MOTION.matches;
}

export function onMotionChange(act: () => void): void {
  REDUCED_MOTION.addEventListener("change", act);
}

export function all(selector: string, inside: ParentNode = document): Array<HTMLElement> {
  return [...inside.querySelectorAll<HTMLElement>(selector)];
}

/** Finds an element the page always has. */
export function one(selector: string, inside: ParentNode = document): HTMLElement {
  const found = inside.querySelector<HTMLElement>(selector);
  if (found === null) {
    throw new Error(`The page has no ${selector}`);
  }
  return found;
}

export function textBox(selector: string): HTMLInputElement {
  const found = one(selector);
  if (!(found instanceof HTMLInputElement)) {
    throw new TypeError(`${selector} is not a text box`);
  }
  return found;
}

export function drawing(selector: string): HTMLCanvasElement {
  const found = one(selector);
  if (!(found instanceof HTMLCanvasElement)) {
    throw new TypeError(`${selector} is not a canvas`);
  }
  return found;
}

/** Says something to people who listen to the page. */
export function announce(text: string): void {
  one("#heard").textContent = text;
}

export function press(buttons: ReadonlyArray<HTMLElement>, chosen: HTMLElement): void {
  for (const button of buttons) {
    button.setAttribute("aria-pressed", String(button === chosen));
  }
}

export function isPressed(button: HTMLElement): boolean {
  return button.getAttribute("aria-pressed") === "true";
}

export function focusQuietly(element: HTMLElement): void {
  element.focus({ preventScroll: true });
}

function indexAfterKey(key: string, at: number, count: number): number | undefined {
  switch (key) {
    case "ArrowDown":
    case "ArrowRight":
      return (at + 1) % count;
    case "ArrowUp":
    case "ArrowLeft":
      return (at - 1 + count) % count;
    case "Home":
      return 0;
    case "End":
      return count - 1;
    default:
      return undefined;
  }
}

/** Moves focus through a list with the arrow keys, Home and End. */
export function moveByKey(
  event: KeyboardEvent,
  from: HTMLElement,
  list: ReadonlyArray<HTMLElement>,
): HTMLElement | undefined {
  const index = indexAfterKey(event.key, list.indexOf(from), list.length);
  const next = index === undefined ? undefined : list[index];
  if (next === undefined) {
    return undefined;
  }
  event.preventDefault();
  next.focus();
  return next;
}

/** Runs once, the first time enough of the element is on screen. */
export function whenSeen(element: HTMLElement, threshold: number, act: () => void): void {
  new IntersectionObserver(
    ([entry], observer) => {
      if (entry === undefined || entry.intersectionRatio < threshold - ROUNDING) {
        return;
      }
      observer.disconnect();
      act();
    },
    { threshold },
  ).observe(element);
}
