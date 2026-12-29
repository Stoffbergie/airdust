// @effect-diagnostics globalDate:off
import type { TraceStep } from "@airdust/contracts";
import { describeFailure } from "@airdust/shared/traceFailure";

const KEPT_MS = 5 * 60_000;
const MAX_KEPT_STEPS = 600;
const MAX_HELD_MS = 30 * 60_000;
const NAMED_KEYS = new Set([
  "enter",
  "escape",
  "tab",
  "backspace",
  "delete",
  "arrowup",
  "arrowdown",
  "arrowleft",
  "arrowright",
]);

let keptSteps: Array<TraceStep> = [];
let heldFromMs = 0;

function forgetOldSteps(): void {
  const nowMs = Date.now();
  const isHeld = heldFromMs > 0 && nowMs - heldFromMs < MAX_HELD_MS;
  const keepFrom = isHeld ? heldFromMs : nowMs - KEPT_MS;
  keptSteps = keptSteps.filter(({ at }) => at >= keepFrom);
}

function keep(step: Omit<TraceStep, "at">): void {
  keptSteps = [...keptSteps.slice(1 - MAX_KEPT_STEPS), { at: Date.now(), ...step }];
  forgetOldSteps();
}

/** Names a control by what it is, and never by what it says. */
function nameControl(target: EventTarget | null): string {
  if (!(target instanceof Element)) return "page";
  const control = target.closest("button, a, input, textarea, select, iframe, [role]");
  const name = control?.getAttribute("role") ?? control?.localName ?? "page";
  return /^[a-z]{1,30}$/.test(name) ? name : "other";
}

function noteClick(event: PointerEvent): void {
  if (event.target instanceof Element && event.target.closest("[data-feedback]") !== null) return;
  const x = Math.max(0, Math.round(event.clientX));
  const y = Math.max(0, Math.round(event.clientY));
  keep({ kind: "click", name: nameControl(event.target), x, y });
}

/** Notes a key once it turned out to be a shortcut. What is typed is never looked at. */
function noteKey(event: KeyboardEvent): void {
  const { target } = event;
  const isTyping =
    target instanceof HTMLElement &&
    (target.isContentEditable || target.matches("input, textarea, select"));
  const key = event.key.toLowerCase();
  const isNamed = NAMED_KEYS.has(key);
  if (isTyping || (!isNamed && !/^[a-z]$/.test(key))) return;
  window.setTimeout(() => {
    if (!isNamed && !event.defaultPrevented) return;
    keep({ kind: "key", name: event.metaKey ? `command-${key}` : key });
  });
}

function noteCrash(error: unknown): void {
  keep({ kind: "crash", name: "window", ...describeFailure(error) });
}

/** Remembers for five minutes, in memory only, where was clicked and which shortcuts were used. */
export function followWindowSteps(): void {
  window.addEventListener("pointerdown", noteClick, { capture: true, passive: true });
  window.addEventListener("keydown", noteKey, { capture: true, passive: true });
  window.addEventListener("error", (event) => noteCrash(event.error));
  window.addEventListener("unhandledrejection", (event) => noteCrash(event.reason));
}

/** Keeps what led up to a report while it is being written. */
export function holdWindowSteps(): void {
  const isHeld = heldFromMs > 0 && Date.now() - heldFromMs < MAX_HELD_MS;
  if (!isHeld) heldFromMs = Date.now() - KEPT_MS;
}

export function releaseWindowSteps(): void {
  heldFromMs = 0;
}

export function listWindowSteps(): ReadonlyArray<TraceStep> {
  forgetOldSteps();
  return keptSteps;
}
