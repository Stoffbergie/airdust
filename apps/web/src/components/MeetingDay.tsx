import { useRef, useState } from "react";

import {
  findClashAt,
  isAskOpen,
  isAskUnderWay,
  measureMinutes,
  nameTimes,
  toEndHour,
  toHour,
  toStartAt,
  writeQuestion,
} from "../lib/meetingAsk.ts";
import { useMeetingDraft } from "../lib/meetingDraft.ts";
import { findMeetingPhase, readStartHour } from "../lib/meetingTimes.ts";
import { useNextFocus } from "../lib/useNextFocus.ts";
import type { RsvpHorizonView } from "../lib/workspaceTypes.ts";
import { MeetingDayLine, type MeetingDayProps } from "./MeetingDayLine.tsx";
import { MeetingDayStrip } from "./MeetingDayStrip.tsx";
import { MeetingQuestion } from "./MeetingQuestion.tsx";

type LaneBlock = RsvpHorizonView["laneBlocks"][number];

/** The hour that was asked for or proposed, for as long as it stands. */
function findRequestedHour(props: MeetingDayProps): number | undefined {
  const { ask, proposedSlotLabel } = props.horizon;
  if (ask !== undefined && isAskUnderWay(ask)) {
    return toHour(props.horizon, ask.startAt, props.clock.useUtc);
  }
  return props.rsvpStatus === "proposed" && proposedSlotLabel !== undefined
    ? readStartHour(proposedSlotLabel)
    : undefined;
}

/** Works out where the meeting is shown and which free time it can still go to. */
function placeMeeting(props: MeetingDayProps, target: LaneBlock, movedTo: number | undefined) {
  const { horizon, clock, rsvpStatus } = props;
  const { suggestedSlot } = horizon;
  const phase = findMeetingPhase(horizon, clock.nowMs);
  const nowHour = toHour(horizon, clock.nowMs, clock.useUtc);
  const isOpen = clock.nowMs < horizon.startAt && rsvpStatus !== "declined";
  const isSlotAhead = suggestedSlot !== undefined && suggestedSlot.startHour >= nowHour;
  const wantedHour = movedTo ?? findRequestedHour(props) ?? target.startHour;
  const isOnStrip = wantedHour >= horizon.windowStartHour && wantedHour < horizon.windowEndHour;
  const startHour = isOnStrip ? wantedHour : target.startHour;
  return {
    phase,
    nowHour,
    startHour,
    endHour: toEndHour(horizon, startHour, clock),
    canAsk: isOpen && horizon.askRoute !== undefined && !isAskOpen(horizon.ask),
    freeSlot: isOpen && isSlotAhead ? suggestedSlot : undefined,
    clash: startHour === target.startHour ? horizon.clash : findClashAt(horizon, startHour, clock),
  };
}

/** Keeps the time that is tried out for the strip view it was tried on, so another drops it. */
function useTriedHour(scope: string) {
  const [tried, setTried] = useState<{ readonly on: string; readonly hour: number } | undefined>();
  return {
    triedHour: tried?.on === scope ? tried.hour : undefined,
    tryHour: (hour: number | undefined) =>
      setTried(hour === undefined ? undefined : { on: scope, hour }),
  };
}

function isOnStrip(horizon: RsvpHorizonView, hour: number): boolean {
  return hour >= horizon.windowStartHour && hour < horizon.windowEndHour;
}

function isDraftOpen(
  horizon: RsvpHorizonView,
  nowMs: number,
  draft: ReturnType<typeof useMeetingDraft>["draft"],
  draftHour: number | undefined,
): boolean {
  if (draft === undefined || draftHour === undefined) return true;
  return (
    draft.meetingStartAt !== horizon.startAt ||
    draft.startAt <= nowMs ||
    !isOnStrip(horizon, draftHour)
  );
}

/** The time the meeting is tried at, and the question about it that was not sent yet. */
function usePickedTime({ horizon, clock }: MeetingDayProps, targetStartHour: number | undefined) {
  const { startAt, askRoute, ask } = horizon;
  const tryScope = `${startAt}:${targetStartHour ?? ""}:${horizon.windowStartHour}:${horizon.windowEndHour}:${clock.useUtc ? "u" : "l"}`;
  const { triedHour, tryHour } = useTriedHour(tryScope);
  const { draft: savedDraft, ...question } = useMeetingDraft(horizon.inviteId);
  const isWaiting = isAskOpen(ask);
  const draft = isWaiting || askRoute === undefined ? undefined : savedDraft;
  const draftHour = draft === undefined ? undefined : toHour(horizon, draft.startAt, clock.useUtc);
  const isTimeOpen = isDraftOpen(horizon, clock.nowMs, draft, draftHour);
  const visibleTried =
    triedHour !== undefined && isOnStrip(horizon, triedHour) ? triedHour : undefined;
  const pickedHour = isTimeOpen ? visibleTried : draftHour;
  return {
    draft,
    question,
    tryHour,
    /** Whether another time can still be picked, which a question about this meeting ends. */
    isTimeOpen,
    movedTo: !isWaiting && clock.nowMs < startAt ? pickedHour : undefined,
  };
}

function isSameMinute(a: number, b: number): boolean {
  return Math.round(a * 60) === Math.round(b * 60);
}

function isValidStart(props: MeetingDayProps, hour: number): boolean {
  const { horizon, clock } = props;
  const maxStart = horizon.windowEndHour - measureMinutes(horizon) / 60;
  if (hour < horizon.windowStartHour || hour >= horizon.windowEndHour || hour > maxStart) {
    return false;
  }
  const startAt = toStartAt(horizon, hour, clock);
  return startAt > clock.nowMs && isSameMinute(toHour(horizon, startAt, clock.useUtc), hour);
}

function resolveMoveHour(props: MeetingDayProps, currentStartHour: number, hour: number): number {
  const { horizon, clock } = props;
  const shown = toHour(horizon, toStartAt(horizon, hour, clock), clock.useUtc);
  if (isSameMinute(shown, hour)) return hour;
  const primary = hour < currentStartHour ? -0.25 : 0.25;
  for (const step of [primary, -primary]) {
    for (let tries = 1; tries <= 12; tries += 1) {
      const candidate = hour + step * tries;
      if (isValidStart(props, candidate)) return candidate;
    }
  }
  return currentStartHour;
}

function findSliderRange(props: MeetingDayProps, target: LaneBlock) {
  const { horizon } = props;
  const maxStart = horizon.windowEndHour - measureMinutes(horizon) / 60;
  const candidates: Array<number> = [];
  for (let step = 0; ; step += 1) {
    const hour = horizon.windowStartHour + step * 0.25;
    if (hour > maxStart + 1e-6) break;
    if (isValidStart(props, hour)) candidates.push(hour);
  }
  const hasMax =
    maxStart >= horizon.windowStartHour &&
    !candidates.some((hour) => isSameMinute(hour, maxStart)) &&
    isValidStart(props, maxStart);
  if (hasMax) candidates.push(maxStart);
  const latest = candidates.at(-1) ?? maxStart;
  return {
    earliest: candidates[0] ?? latest,
    latest,
    canSlide: candidates.some((hour) => !isSameMinute(hour, target.startHour)),
  };
}

function describeMeetingPick(
  props: MeetingDayProps,
  target: LaneBlock,
  hour: number,
  routeId: string,
) {
  const { horizon, clock } = props;
  const startAt = toStartAt(horizon, hour, clock);
  const shownHour = toHour(horizon, startAt, clock.useUtc);
  const words = nameTimes(
    horizon,
    { from: target.startHour, to: shownHour, askedStartAt: startAt },
    clock.useUtc,
  );
  return {
    meetingStartAt: horizon.startAt,
    startAt,
    routeId,
    suggestedText: writeQuestion(horizon, words),
    words,
  };
}

/** The day around a meeting, where it can be moved to a free time to ask the organiser for it. */
export function MeetingDay(props: MeetingDayProps) {
  const { horizon } = props;
  const { askRoute } = horizon;
  const target = horizon.laneBlocks.find((block) => block.isTarget);
  const picked = usePickedTime(props, target?.startHour);
  const { draft, question, tryHour, isTimeOpen, movedTo } = picked;
  const [hasStarted, setHasStarted] = useState(false);
  const dayRef = useRef<HTMLDivElement>(null);
  const { moveFocus, focusHandlers } = useNextFocus(dayRef);

  if (target === undefined) return null;
  const isDeclined = props.rsvpStatus === "declined";
  const { phase, canAsk, ...place } = placeMeeting(props, target, movedTo);
  const freeHour = place.freeSlot?.startHour;
  const moveTo = (hour: number) => {
    const shown = resolveMoveHour(props, place.startHour, hour);
    tryHour(isSameMinute(shown, target.startHour) ? undefined : shown);
  };
  const nextHour = [movedTo, freeHour].find(
    (hour): hour is number =>
      hour !== undefined && isValidStart(props, hour) && !isSameMinute(hour, target.startHour),
  );
  const sliderRange = findSliderRange(props, target);
  const canPickAgain = canAsk && (sliderRange.canSlide || nextHour !== undefined);
  const describePick = (hour: number, routeId: string) =>
    describeMeetingPick(props, target, hour, routeId);

  return (
    <div ref={dayRef} tabIndex={-1} className="outline-none" {...focusHandlers}>
      <MeetingDayStrip
        horizon={horizon}
        calendars={props.calendars}
        isDeclined={isDeclined}
        sliderRange={sliderRange}
        onMove={canAsk && isTimeOpen ? moveTo : undefined}
        onPickFree={(hour) => {
          moveTo(hour);
          moveFocus("line");
        }}
        {...place}
      />
      {(isAskOpen(horizon.ask) || (phase !== "over" && !isDeclined)) && (
        <div data-day-line className="mt-2.5 empty:hidden">
          {draft !== undefined && askRoute !== undefined ? (
            <MeetingQuestion
              {...props}
              route={askRoute}
              draft={draft}
              canPickAgain={canPickAgain}
              nextHour={canAsk ? nextHour : undefined}
              takesFocus={hasStarted}
              onUpdate={question.update}
              onPickAgain={(hour) => {
                question.pickAgain(describePick(hour, draft.routeId));
                tryHour(undefined);
                moveFocus("question");
              }}
              onSent={() => {
                question.clearSent(draft);
                tryHour(undefined);
                moveFocus("line");
              }}
              onRefused={() => moveFocus("question")}
              onCancel={() => {
                question.cancel(draft.sendId);
                tryHour(undefined);
                moveFocus("strip");
              }}
            />
          ) : (
            <MeetingDayLine
              {...props}
              target={target}
              phase={phase}
              nowHour={place.nowHour}
              movedTo={movedTo}
              freeHour={freeHour}
              onStartAsking={(hour) => {
                if (askRoute === undefined) return;
                question.start(describePick(hour, askRoute.id));
                tryHour(undefined);
                setHasStarted(true);
              }}
              onTakenBack={() => moveFocus("strip")}
            />
          )}
        </div>
      )}
    </div>
  );
}
