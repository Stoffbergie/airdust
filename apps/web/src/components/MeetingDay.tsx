import { useRef, useState } from "react";

import {
  findClashAt,
  isAskOpen,
  isAskUnderWay,
  nameTimes,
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
  const isOpen = phase === "ahead" && rsvpStatus !== "declined";
  const isSlotAhead = suggestedSlot !== undefined && suggestedSlot.startHour >= nowHour;
  const wantedHour = movedTo ?? findRequestedHour(props) ?? target.startHour;
  const isOnStrip = wantedHour >= horizon.windowStartHour && wantedHour < horizon.windowEndHour;
  const startHour = isOnStrip ? wantedHour : target.startHour;
  return {
    phase,
    nowHour,
    startHour,
    canAsk: isOpen && horizon.askRoute !== undefined && !isAskOpen(horizon.ask),
    freeSlot: isOpen && isSlotAhead ? suggestedSlot : undefined,
    clash: startHour === target.startHour ? horizon.clash : findClashAt(horizon, startHour),
  };
}

/** Keeps the time that is tried out for the start it was tried on, so another start drops it. */
function useTriedHour(meetingStartAt: number) {
  const [tried, setTried] = useState<{ readonly on: number; readonly hour: number } | undefined>();
  return {
    triedHour: tried?.on === meetingStartAt ? tried.hour : undefined,
    tryHour: (hour: number | undefined) =>
      setTried(hour === undefined ? undefined : { on: meetingStartAt, hour }),
  };
}

/** The time the meeting is tried at, and the question about it that was not sent yet. */
function usePickedTime({ horizon, clock }: MeetingDayProps) {
  const { startAt, askRoute, ask } = horizon;
  const { triedHour, tryHour } = useTriedHour(startAt);
  const { draft: savedDraft, ...question } = useMeetingDraft(horizon.inviteId);
  const isWaiting = isAskOpen(ask);
  const draft = isWaiting || askRoute === undefined ? undefined : savedDraft;
  const isTimeOpen = draft?.meetingStartAt !== startAt || draft.startAt <= clock.nowMs;
  const canShow = !isWaiting && clock.nowMs < startAt;
  const pickedHour = isTimeOpen ? triedHour : toHour(horizon, draft.startAt, clock.useUtc);
  return {
    draft,
    question,
    tryHour,
    /** Whether another time can still be picked, which a question about this meeting ends. */
    isTimeOpen,
    movedTo: canShow ? pickedHour : undefined,
  };
}

/** The day around a meeting, where it can be moved to a free time to ask the organiser for it. */
export function MeetingDay(props: MeetingDayProps) {
  const { horizon } = props;
  const { askRoute } = horizon;
  const target = horizon.laneBlocks.find((block) => block.isTarget);
  const picked = usePickedTime(props);
  const { draft, question, tryHour, isTimeOpen, movedTo } = picked;
  const [hasStarted, setHasStarted] = useState(false);
  const dayRef = useRef<HTMLDivElement>(null);
  const { moveFocus, focusHandlers } = useNextFocus(dayRef);

  if (target === undefined) return null;
  const isDeclined = props.rsvpStatus === "declined";
  const { phase, canAsk, ...place } = placeMeeting(props, target, movedTo);
  const freeHour = place.freeSlot?.startHour;
  const moveTo = (hour: number) => {
    const shown = toHour(horizon, toStartAt(horizon, hour, props.clock), props.clock.useUtc);
    tryHour(shown === target.startHour ? undefined : shown);
  };
  const nextHour = [movedTo, freeHour].find(
    (hour) => hour !== undefined && toStartAt(horizon, hour, props.clock) > props.clock.nowMs,
  );
  const describePick = (hour: number, routeId: string) => {
    const { useUtc } = props.clock;
    const startAt = toStartAt(horizon, hour, props.clock);
    const shownHour = toHour(horizon, startAt, useUtc);
    const words = nameTimes(horizon, { from: target.startHour, to: shownHour }, useUtc);
    return {
      meetingStartAt: horizon.startAt,
      startAt,
      routeId,
      suggestedText: writeQuestion(horizon, words),
      words,
    };
  };

  return (
    <div ref={dayRef} tabIndex={-1} className="outline-none" {...focusHandlers}>
      <MeetingDayStrip
        horizon={horizon}
        calendars={props.calendars}
        isDeclined={isDeclined}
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
              canPickAgain={canAsk}
              nextHour={canAsk ? nextHour : undefined}
              takesFocus={hasStarted}
              onUpdate={question.update}
              onPickAgain={(hour) => {
                question.pickAgain(describePick(hour, draft.routeId));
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
