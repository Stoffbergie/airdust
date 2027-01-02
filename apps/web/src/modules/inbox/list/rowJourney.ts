import { exitSideways } from "./rowExit.ts";
import {
  changeLook,
  makeGround,
  makeLook,
  type PartsNow,
  readGroundHeight,
  readPartsNow,
  removeFromLayer,
  stopParts,
  updateLook,
} from "./rowLook.ts";
import { slide, slideAlong, stopSliding } from "./slide.ts";

const SHORTEST_MS = 420;
const MS_PER_PX = 0.1;
const MOST_EXTRA_MS = 60;
/** Longer than any journey, which ends it. */
const HIDDEN_MS = 10_000;

export interface Trip {
  readonly id: string;
  /** The row as it was, which is not in the list any more. */
  readonly left: HTMLElement | undefined;
  readonly landing: HTMLElement | undefined;
  /** Where it ends, in pixels from the top of the list. */
  readonly top: number;
  readonly distance: number;
  /** Whether its buttons were showing, in the place of its time. */
  readonly hasButtons: boolean;
}

/** What changed for a row that is on its way. */
interface Detour {
  readonly top: number;
  readonly scrolledBy: number;
  readonly landing: HTMLElement | undefined;
}

interface Journey {
  readonly root: HTMLElement;
  readonly ground: HTMLElement;
  /** The look it left with, and the one that it lands with. */
  readonly left: HTMLElement;
  readonly look: HTMLElement;
  /** Where it ends, in pixels from the top of the list. */
  top: number;
  /** The row in the list, which stays out of sight until this one is there. */
  landing: HTMLElement | undefined;
  hidden: Animation | undefined;
}

/** A longer way takes a little more time. */
export function readTravelTime(distance: number): number {
  return SHORTEST_MS + Math.min(Math.abs(distance) * MS_PER_PX, MOST_EXTRA_MS);
}

function hide(row: HTMLElement | undefined): Animation | undefined {
  return row?.animate({ opacity: [0, 0] }, { duration: HIDDEN_MS });
}

/** What a journey starts from: the row in the list, or the one that was on its way already. */
interface Start {
  readonly root: HTMLElement;
  readonly left: HTMLElement;
  readonly now: PartsNow | undefined;
  readonly height: number | undefined;
}

function startFromRow(row: HTMLElement): Start {
  const root = document.createElement("div");
  root.className = "absolute inset-x-0";
  slideAlong(root, row);
  return { root, left: makeLook(row), now: undefined, height: undefined };
}

function startFromJourney({ root, ground, left, look, hidden }: Journey): Start {
  const now = readPartsNow(root, left, look);
  const height = readGroundHeight(root, ground);
  hidden?.cancel();
  return { root, left: look, now, height };
}

/** The rows that are on their way over the list, each until it is the row that it becomes. */
export class RowJourneys {
  private readonly journeys = new Map<string, Journey>();

  has(id: string): boolean {
    return this.journeys.has(id);
  }

  isEmpty(): boolean {
    return this.journeys.size === 0;
  }

  /** Whether a row is on its way to this place. */
  isBoundFor(id: string, top: number): boolean {
    return this.journeys.get(id)?.top === top;
  }

  /** Whether a row on its way turns into this one in the list. */
  isBecoming(id: string, landing: HTMLElement | undefined): boolean {
    const journey = this.journeys.get(id);
    return journey !== undefined && journey.landing === landing;
  }

  start(layer: HTMLElement, trip: Trip): void {
    const from = this.readStart(trip);
    if (from === undefined) return;
    const { root, left, now, height } = from;
    const { landing, top, distance } = trip;
    const duration = readTravelTime(distance);
    const look = landing && makeLook(landing);
    if (look !== undefined) stopParts(left);
    root.style.top = `${String(top)}px`;
    root.replaceChildren(...(look === undefined ? [left] : [look, left]));
    layer.append(root);

    const leftHeight = height ?? left.offsetHeight;
    const ground = makeGround(leftHeight, look?.offsetHeight ?? leftHeight, duration);
    changeLook({ root, left, look, now, hasButtons: trip.hasButtons, duration });
    root.prepend(ground);
    slide(root, distance, duration);
    const journey = { root, ground, left, look: look ?? left, top, landing, hidden: hide(landing) };
    this.journeys.set(trip.id, journey);
    this.endWhenDone(trip.id, journey);
  }

  /**
   * Takes a row that is on its way along when its place, the list itself or the row that it becomes
   * changes meanwhile. One that left for a place out of sight turns into its row once that is
   * there.
   */
  follow(id: string, change: Detour, durationMs: number): void {
    const journey = this.journeys.get(id);
    if (journey === undefined) return;
    const { top, scrolledBy, landing } = change;
    const distance = journey.top - top + scrolledBy;
    const layer = journey.root.parentElement;
    if (landing !== undefined && journey.look === journey.left && layer !== null) {
      this.start(layer, { id, left: undefined, landing, top, distance, hasButtons: false });
      return;
    }
    journey.top = top;
    journey.root.style.top = `${String(top)}px`;
    if (landing !== undefined) updateLook(journey.look, landing);
    if (landing !== journey.landing) {
      journey.hidden?.cancel();
      journey.hidden = hide(landing);
      journey.landing = landing;
    }
    slide(journey.root, distance, durationMs);
    this.endWhenDone(id, journey);
  }

  /** Has a row on its way leave the list from where it is now. */
  leave(id: string, scrolledBy: number): void {
    const journey = this.journeys.get(id);
    if (journey === undefined) return;
    this.journeys.delete(id);
    journey.hidden?.cancel();
    journey.root.style.top = `${String(journey.top + scrolledBy)}px`;
    exitSideways(journey.root, id);
  }

  endAll(): void {
    for (const id of this.journeys.keys()) this.end(id);
  }

  private readStart({ id, left }: Trip): Start | undefined {
    const running = this.journeys.get(id);
    if (running !== undefined) return startFromJourney(running);
    return left && startFromRow(left);
  }

  private end(id: string): void {
    const journey = this.journeys.get(id);
    if (journey === undefined) return;
    this.journeys.delete(id);
    stopSliding(journey.root);
    journey.hidden?.cancel();
    removeFromLayer(journey.root);
  }

  private endWhenDone(id: string, journey: Journey): void {
    const animations = journey.root.getAnimations({ subtree: true });
    void Promise.allSettled(animations.map(({ finished }) => finished)).then(() => {
      const isMoving = journey.root
        .getAnimations({ subtree: true })
        .some(({ playState }) => playState === "running");
      if (!isMoving && this.journeys.get(id) === journey) this.end(id);
    });
  }
}
