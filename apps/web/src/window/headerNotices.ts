// @effect-diagnostics globalDate:off globalTimers:off
import { type RefObject, useEffect, useId, useSyncExternalStore } from "react";

const SHOWN_MS = 5_000;
/** An action can open another page right after it. What it says belongs to that one then. */
const SETTLES_AFTER_MS = 1_000;
/** One that no header got to show is not kept for ever. */
const UNSEEN_MS = 30_000;

/**
 * Which header says something when there are several: the one of what is in front. A pane beside
 * the page only does while it covers the page.
 */
export type HeaderLevel = "list" | "beside" | "page" | "window";
const LEVELS: ReadonlyArray<HeaderLevel> = ["list", "beside", "page", "window"];

interface NoticeOptions {
  /** Another notice with the same id takes the place of this one. */
  readonly id?: string | undefined;
  readonly description?: string | undefined;
  /** Without an end it stays until the person closes it. */
  readonly duration?: number | undefined;
  /** About something from before, so closing the window that happened to be open keeps it. */
  readonly outlivesWindow?: boolean | undefined;
  readonly isError?: boolean | undefined;
  /** A few words about the list, for its own header to say while that is in sight. */
  readonly isAboutList?: boolean | undefined;
  readonly action?: { readonly label: string; readonly onAction: () => unknown } | undefined;
  readonly onDismiss?: (() => void) | undefined;
}

/** What just happened, in words beside the buttons in a header. */
export interface HeaderNotice extends NoticeOptions {
  readonly id: string;
  readonly text: string;
  readonly duration: number;
}

interface HeaderPlace {
  readonly slotId: string;
  readonly level: HeaderLevel;
  /** What the header is about, such as the open conversation. */
  readonly page: string;
  readonly element: RefObject<HTMLElement | null>;
}

let notices: ReadonlyArray<HeaderNotice> = [];
let places: ReadonlyArray<HeaderPlace> = [];
/** The page that each notice belongs to, once it stood there for a moment. */
const pageOf = new Map<HeaderNotice, string>();
const hasClock = new WeakSet<HeaderNotice>();
const listeners = new Set<() => void>();
let heldId: string | undefined;
let lastNumber = 0;

function publish(): void {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The header that says a notice: the one in front, unless the list says it. */
function findPlaceOf(notice: HeaderNotice): HeaderPlace | undefined {
  const seen = places.filter(
    ({ element }) =>
      element.current?.checkVisibility({ visibilityProperty: true }) === true &&
      element.current.closest("[inert]") === null,
  );
  const list = seen.find(({ level }) => level === "list");
  if (notice.isAboutList === true && list !== undefined) return list;
  return seen.reduce<HeaderPlace | undefined>((front, place) => {
    const isBehind =
      front !== undefined && LEVELS.indexOf(place.level) < LEVELS.indexOf(front.level);
    return isBehind ? front : place;
  }, undefined);
}

function remove(notice: HeaderNotice): void {
  if (!notices.includes(notice)) return;
  notices = notices.filter((entry) => entry !== notice);
  pageOf.delete(notice);
  if (heldId === notice.id) heldId = undefined;
  publish();
  notice.onDismiss?.();
}

function removeUnlessHeld(notice: HeaderNotice): void {
  if (heldId === notice.id) setTimeout(() => removeUnlessHeld(notice), SHOWN_MS);
  else remove(notice);
}

/** Its time starts when it is first seen, as another one can stand before it. */
function startClock(notice: HeaderNotice): void {
  if (notice.duration === Infinity || hasClock.has(notice)) return;
  hasClock.add(notice);
  setTimeout(() => removeUnlessHeld(notice), notice.duration);
}

/** Words about a list only belong to a list, so that they are there when it comes in sight. */
function bindToPage(notice: HeaderNotice): void {
  const place = findPlaceOf(notice);
  const isOffList = notice.isAboutList === true && place?.level !== "list";
  if (place === undefined || isOffList || pageOf.has(notice) || !notices.includes(notice)) return;
  pageOf.set(notice, place.page);
}

function settleSoon(notice: HeaderNotice): void {
  if (notice.isAboutList === true) bindToPage(notice);
  setTimeout(() => bindToPage(notice), SETTLES_AFTER_MS);
}

/** What a window said goes with it, apart from what came from before. */
function leaveWindow(page: string): void {
  for (const notice of notices.filter((entry) => pageOf.get(entry) === page)) {
    if (notice.outlivesWindow === true) {
      pageOf.delete(notice);
      settleSoon(notice);
    } else {
      remove(notice);
    }
  }
}

/** Ends what was said under this id. */
export function endTold(id: string): void {
  const notice = notices.find((entry) => entry.id === id);
  if (notice !== undefined) remove(notice);
}

/**
 * Says something in the header of the page on screen, and returns its id. It stays with that page:
 * who goes to another one does not take it along, and finds it again for as long as it lasts.
 */
export function tell(text: string, options: NoticeOptions = {}): string {
  lastNumber += 1;
  const { id = `told-${String(lastNumber)}`, duration = SHOWN_MS } = options;
  const notice: HeaderNotice = { ...options, id, duration, text };
  endTold(id);
  notices = [...notices, notice];
  publish();
  setTimeout(() => startClock(notice), UNSEEN_MS);
  settleSoon(notice);
  return id;
}

/** Runs what a notice offers. It stays until that is done, so that a failure is not alone. */
export async function runNoticeAction(notice: HeaderNotice): Promise<void> {
  await notice.action?.onAction();
  remove(notice);
}

/** Keeps a notice while the pointer or the keyboard is on it. */
export function holdNotice(id: string | undefined): void {
  heldId = id;
}

function findShown(slotId: string): HeaderNotice | undefined {
  const isHere = (notice: HeaderNotice) => {
    const place = findPlaceOf(notice);
    return place?.slotId === slotId && (pageOf.get(notice) ?? place.page) === place.page;
  };
  return notices.findLast(isHere);
}

/** What the header has to say now, when it is the one in front. */
export function useHeaderNotice(
  level: HeaderLevel,
  page: string,
  element: RefObject<HTMLElement | null>,
): HeaderNotice | undefined {
  const slotId = useId();
  useEffect(() => {
    places = [...places, { slotId, level, page, element }];
    publish();
    return () => {
      places = places.filter((place) => place.slotId !== slotId);
      if (level === "window") leaveWindow(page);
      publish();
    };
  }, [slotId, level, page, element]);
  const notice = useSyncExternalStore(subscribe, () => findShown(slotId));
  useEffect(() => {
    if (notice === undefined) return undefined;
    startClock(notice);
    return () => holdNotice(undefined);
  }, [notice]);
  return notice;
}
