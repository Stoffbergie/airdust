import { blowAway } from "./dustFlight.ts";
import { all, focusQuietly, isStill, one, whenSeen } from "./page.ts";

const DAY_STARTS_AT = 9;
const MEETING_LENGTH = 0.75;
const DENTIST = { start: 11, end: 11.75 };
const EARLIEST = 9.75;
const LATEST = 12.25;
const INES_ANSWERS_AFTER_MS = 1500;
const INVITE_SETTLES_AFTER_MS = 420;
const HEADER_HEIGHT = 80;
/** How far the focus outline reaches outside the meeting. */
const FOCUS_REACH = 8;
/** The share of the screen that the day has to rise above before its answer is pinned. */
const PINS_BELOW = 0.45;
const WIDEST_COLUMN_LAYOUT = 900;

const KEY_STEPS: ReadonlyMap<string, number> = new Map([
  ["ArrowRight", 0.25],
  ["ArrowDown", 0.25],
  ["ArrowLeft", -0.25],
  ["ArrowUp", -0.25],
  ["PageDown", 1],
  ["PageUp", -1],
  ["End", 9],
  ["Home", -9],
]);

const KEYS_THAT_LEAVE: ReadonlySet<string> = new Set(["Tab", " "]);

const invite = one("#invite");
const overlap = one("#overlap");
const suggest = one("#suggest");
const verdict = one("#verdict span");
const times = all("[data-start]");
let start = 10.5;
let answerWait = 0;
let viewWait = 0;
let hasWandered = false;

function clock(time: number): string {
  const hours = String(Math.floor(time)).padStart(2, "0");
  const minutes = String(Math.round((time % 1) * 60)).padStart(2, "0");
  return `${hours}:${minutes}`;
}

function clashesAt(time: number): boolean {
  return time < DENTIST.end && time + MEETING_LENGTH > DENTIST.start;
}

function keepInDay(time: number): number {
  return Math.min(LATEST, Math.max(EARLIEST, time));
}

/** Hours stand under each other on a small screen and side by side on a wide one. */
function isColumn(): boolean {
  return innerWidth <= WIDEST_COLUMN_LAYOUT;
}

function showOverlap(time: number, isClash: boolean): void {
  const from = Math.max(time, DENTIST.start);
  const long = Math.max(0, Math.min(time + MEETING_LENGTH, DENTIST.end) - from);
  overlap.style.setProperty("--from", String(from - DAY_STARTS_AT));
  overlap.style.setProperty("--long", String(long));
  overlap.classList.toggle("off", !isClash);
}

function moveInvite(time: number): void {
  if (time === start) {
    return;
  }
  const isClash = clashesAt(time);
  const slot = `${clock(time)} to ${clock(time + MEETING_LENGTH)}`;
  if (clashesAt(start) && !isClash) {
    blowAway(overlap);
  }
  start = time;
  window.clearTimeout(answerWait);
  showOverlap(time, isClash);
  suggest.setAttribute("aria-disabled", String(isClash));
  suggest.textContent = isClash ? "Suggest it" : `Suggest ${clock(time)}`;
  for (const button of times) {
    button.setAttribute("aria-pressed", String(Number(button.dataset.start) === time));
  }
  invite.style.setProperty("--at", String(time - DAY_STARTS_AT));
  invite.classList.toggle("clash", isClash);
  invite.setAttribute("aria-valuenow", String(time));
  invite.setAttribute(
    "aria-valuetext",
    `${slot}, ${isClash ? "clashes with the dentist" : "you’re free"}`,
  );
  one("#slot").textContent = slot;
  one("#day").classList.toggle("clashes", isClash);
  one("#verdict").classList.toggle("free", !isClash);
  verdict.textContent = isClash ? "Clashes with the dentist" : "You’re free then";
}

/**
 * Keeps the moved meeting below the page header and above a pinned answer. A meeting that is cut
 * off by the screen moves up far enough for the answer too, because that scroll can pin it.
 */
function keepInviteInView(): void {
  if (!isColumn()) {
    return;
  }
  const answer = one(".cal .ask");
  const isPinned = one(".cal").classList.contains("pinned");
  const block = invite.getBoundingClientRect();
  const visibleEnd = isPinned ? answer.getBoundingClientRect().top : innerHeight;
  const roomyEnd = isPinned ? visibleEnd : innerHeight - answer.offsetHeight;
  const isCut = block.bottom + FOCUS_REACH > visibleEnd;
  const hidden = isCut ? block.bottom + 16 - roomyEnd : 0;
  const covered = Math.min(0, block.top - HEADER_HEIGHT);
  const top = hidden > 0 ? hidden : covered;
  if (top !== 0) {
    scrollBy({ top, behavior: isStill() ? "auto" : "smooth" });
  }
}

/** Follows the meeting once it has arrived, unless someone went elsewhere in the meantime. */
function followInvite(): void {
  window.clearTimeout(viewWait);
  hasWandered = false;
  viewWait = window.setTimeout(() => {
    if (!hasWandered && one(".cal").contains(document.activeElement)) {
      keepInviteInView();
    }
  }, INVITE_SETTLES_AFTER_MS);
}

function suggestTime(): void {
  if (suggest.getAttribute("aria-disabled") === "true") {
    return;
  }
  suggest.setAttribute("aria-disabled", "true");
  suggest.textContent = "Suggested";
  verdict.textContent = "Sent to Ines";
  answerWait = window.setTimeout(() => {
    verdict.textContent = `Ines says ${clock(start)} is perfect`;
  }, INES_ANSWERS_AFTER_MS);
}

function dragInvite(): void {
  let grip: { readonly at: number; readonly start: number; readonly hour: number } | null = null;
  const along = (event: PointerEvent) => (isColumn() ? event.clientY : event.clientX);

  invite.addEventListener("pointerdown", (event) => {
    if (!event.isPrimary) {
      return;
    }
    const isOnGrip = event.target instanceof Element && event.target.closest(".grip") !== null;
    if (isColumn() && event.pointerType === "touch" && !isOnGrip) {
      return;
    }
    const { width, height } = one(".hour.main").getBoundingClientRect();
    grip = { at: along(event), start, hour: isColumn() ? height : width };
    invite.setPointerCapture(event.pointerId);
    invite.classList.add("held");
  });
  invite.addEventListener("pointermove", (event) => {
    if (grip === null || !event.isPrimary) {
      return;
    }
    const moved = (along(event) - grip.at) / grip.hour;
    moveInvite(keepInDay(Math.round((grip.start + moved) * 4) / 4));
  });
  const letGo = (event: PointerEvent) => {
    if (!event.isPrimary) {
      return;
    }
    grip = null;
    invite.classList.remove("held");
  };
  invite.addEventListener("pointerup", letGo);
  invite.addEventListener("pointercancel", letGo);
}

/** Keeps the answer on screen while the day fills the upper part of it. */
function pinAnswer(): void {
  let observer: IntersectionObserver | undefined;
  const watch = () => {
    observer?.disconnect();
    observer = new IntersectionObserver(
      ([entry]) => {
        one(".cal").classList.toggle("pinned", entry?.isIntersecting === true);
      },
      { rootMargin: `0px 0px ${Math.round(innerHeight * -PINS_BELOW)}px 0px` },
    );
    observer.observe(one("#day"));
  };
  watch();
  addEventListener("resize", watch);
}

export function startCalendar(): void {
  for (const button of times) {
    button.addEventListener("click", () => {
      focusQuietly(button);
      moveInvite(Number(button.dataset.start));
      followInvite();
    });
  }
  suggest.addEventListener("click", suggestTime);
  invite.addEventListener("keydown", (event) => {
    const step = KEY_STEPS.get(event.key);
    if (step === undefined) {
      hasWandered ||= KEYS_THAT_LEAVE.has(event.key);
      return;
    }
    event.preventDefault();
    moveInvite(keepInDay(start + step));
    followInvite();
  });
  for (const gesture of ["wheel", "touchmove"]) {
    addEventListener(
      gesture,
      () => {
        hasWandered = true;
      },
      { passive: true },
    );
  }
  dragInvite();
  whenSeen(invite, 1, () => {
    invite.classList.add("nudge");
  });
  pinAnswer();
}
