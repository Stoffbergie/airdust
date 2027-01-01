import { isAllDayLike, isAttended } from "@airdust/shared/calendar/calendarLayout";

import type { CalendarEventItem } from "../../../workspace/workspaceTypes.ts";
import { EVENT_BLOCK_TEXT } from "../views/eventBlockText.ts";
import { countMinutes } from "./meetingTimes.ts";

const LONGEST_REACH_HOURS = 40 / 60;
const LABEL_GAP_PX = 3;

/** How large a grid draws its hours and its meetings. */
export interface GridScale {
  readonly hourHeight: number;
  readonly compact: boolean;
}

/** The time now, and how far down the grid it is. */
export interface GridNow {
  readonly ms: number;
  readonly topPx: number;
}

/**
 * Where the time of a meeting is written: `above` or `below` its top by some pixels, or `beside`
 * its name when nothing else is free.
 */
export type CuePlace =
  | { readonly at: "above" | "below"; readonly px: number }
  | { readonly at: "beside" };

/** What tells how long it is until a meeting starts, or until the one that is on ends. */
export interface MeetingCue {
  /** How far the colour of the meeting reaches up from its top. */
  readonly reachPx: number;
  /** Where the part that is still to come begins, for a meeting that is on. */
  readonly restFromPx: number | undefined;
  readonly kind: "next" | "running";
  readonly minutes: number;
  /** Left out for all but one of the meetings that start together. */
  readonly place: CuePlace | undefined;
}

interface MeetingBox {
  readonly ev: CalendarEventItem;
  readonly topPx: number;
  readonly bottomPx: number;
}

/** Where a meeting is in the grid, and whether its name is all it has room for. */
export function measureMeeting(ev: CalendarEventItem, { hourHeight, compact }: GridScale) {
  const topPx = Math.max(0, ev.startHour * hourHeight);
  const heightPx = Math.max(compact ? 14 : 19, (ev.durationMinutes / 60) * hourHeight - 2);
  return { topPx, heightPx, isShort: ev.durationMinutes <= 30 || heightPx < 34 };
}

function findBox(ev: CalendarEventItem, scale: GridScale): MeetingBox {
  const { topPx, heightPx } = measureMeeting(ev, scale);
  return { ev, topPx, bottomPx: topPx + heightPx };
}

function sharesWidth(a: CalendarEventItem, b: CalendarEventItem): boolean {
  const [fromA, fromB] = [
    a.conflictColumn / a.conflictColumns,
    b.conflictColumn / b.conflictColumns,
  ];
  return (
    fromA < fromB + 1 / b.conflictColumns - 0.01 && fromB < fromA + 1 / a.conflictColumns - 0.01
  );
}

/**
 * Finds the meetings to count to: the next to start, or the one that is on if it ends before. One
 * for which another time is proposed shows that time, so it is not counted to.
 */
function findCountedMeetings(events: ReadonlyArray<CalendarEventItem>, nowMs: number) {
  const attended = events.filter(
    (ev) =>
      isAttended(ev) &&
      !isAllDayLike(ev) &&
      !(ev.rsvpStatus === "proposed" && ev.proposedSlotLabel !== undefined),
  );
  const minuteOf = (ms: number) => Math.floor(ms / 60_000);
  const now = minuteOf(nowMs);
  const nextStart = Math.min(
    ...attended.map((ev) => minuteOf(ev.startAt)).filter((start) => start > now),
  );
  const [running] = attended
    .filter((ev) => minuteOf(ev.startAt) <= now && minuteOf(ev.endAt) > now)
    .toSorted((a, b) => b.startAt - a.startAt || a.endAt - b.endAt);
  if (running !== undefined && minuteOf(running.endAt) <= nextStart) return { running, next: [] };
  const next = attended
    .filter((ev) => minuteOf(ev.startAt) === nextStart)
    .toSorted((a, b) => a.conflictColumn - b.conflictColumn);
  return { running: undefined, next };
}

/** Keeps the time on one of the meetings that start together, if possible one with room above it. */
function labelOne(cues: ReadonlyMap<string, MeetingCue>): ReadonlyMap<string, MeetingCue> {
  const ids = [...cues.keys()];
  const labelledId = ids.find((id) => cues.get(id)?.place?.at === "above") ?? ids[0];
  return new Map(
    [...cues].map(([id, cue]) => [id, id === labelledId ? cue : { ...cue, place: undefined }]),
  );
}

/**
 * Works out how the meetings of today show how long it is until the next one starts, or until the
 * one that is on ends. A meeting that is on but drawn below the red line gets nothing: that is so
 * just after midnight, and in the hour that comes twice when the clocks go back.
 */
export function findMeetingCues(
  events: ReadonlyArray<CalendarEventItem>,
  now: GridNow,
  scale: GridScale,
): ReadonlyMap<string, MeetingCue> {
  const { cuePx: labelPx, endPx } = EVENT_BLOCK_TEXT[scale.compact ? "compact" : "regular"];
  const boxes = events.map((ev) => findBox(ev, scale));

  const isFreeAbove = (ev: CalendarEventItem, linePx: number): boolean =>
    linePx >= labelPx &&
    !boxes.some(
      (box) =>
        box.ev.id !== ev.id &&
        sharesWidth(box.ev, ev) &&
        box.topPx < linePx &&
        box.bottomPx > linePx - labelPx - LABEL_GAP_PX,
    );

  const cueNext = (ev: CalendarEventItem): MeetingCue => {
    const { topPx } = measureMeeting(ev, scale);
    const earlier = boxes.filter((box) => box.topPx < topPx && sharesWidth(box.ev, ev));
    const roomPx = topPx - Math.max(now.topPx, ...earlier.map((box) => box.bottomPx));
    const reaches = roomPx >= labelPx + 2;
    const findPlace = (): CuePlace => {
      if (reaches) return { at: "above", px: scale.compact ? 1 : LABEL_GAP_PX };
      if (!isFreeAbove(ev, now.topPx) || roomPx < topPx - now.topPx) return { at: "beside" };
      return { at: "above", px: topPx - now.topPx + LABEL_GAP_PX };
    };
    return {
      kind: "next",
      minutes: countMinutes(now.ms, ev.startAt),
      reachPx: reaches ? Math.min(roomPx - 1, LONGEST_REACH_HOURS * scale.hourHeight) : 0,
      restFromPx: undefined,
      place: findPlace(),
    };
  };

  const cueRunning = (ev: CalendarEventItem): MeetingCue | undefined => {
    const { topPx, heightPx, isShort } = measureMeeting(ev, scale);
    const restFromPx = Math.max(0, now.topPx - topPx);
    if (topPx - now.topPx > scale.hourHeight / 60) return undefined;
    const belowPx = Math.max(restFromPx + LABEL_GAP_PX, endPx);
    const findPlace = (): CuePlace => {
      if (!isShort && belowPx + labelPx <= heightPx) return { at: "below", px: belowPx };
      return isFreeAbove(ev, topPx) ? { at: "above", px: LABEL_GAP_PX } : { at: "beside" };
    };
    return {
      kind: "running",
      minutes: countMinutes(now.ms, ev.endAt),
      reachPx: 0,
      restFromPx,
      place: findPlace(),
    };
  };

  const { running, next } = findCountedMeetings(events, now.ms);
  if (running !== undefined) {
    const cue = cueRunning(running);
    return new Map(cue === undefined ? [] : [[running.id, cue]]);
  }
  return labelOne(new Map(next.map((ev) => [ev.id, cueNext(ev)])));
}
