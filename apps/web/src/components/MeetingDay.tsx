import { useRef, useState } from "react";

import { findEventColor } from "../lib/calendarColors.ts";
import {
  findClashAt,
  isAskOpen,
  isAskUnderWay,
  measureMinutes,
  toStartAt,
  writeQuestion,
} from "../lib/meetingAsk.ts";
import { type MeetingDraft, useMeetingDraft } from "../lib/meetingDraft.ts";
import {
  describeClash,
  findMeetingPhase,
  formatHourOfDay,
  readStartHour,
} from "../lib/meetingTimes.ts";
import { useNextFocus } from "../lib/useNextFocus.ts";
import type { RsvpHorizonView } from "../lib/workspaceTypes.ts";
import { AskOrganizerCard } from "./AskOrganizerCard.tsx";
import { MeetingDayLine, type MeetingDayProps } from "./MeetingDayLine.tsx";
import { MeetingDayStrip } from "./MeetingDayStrip.tsx";
import { ClashLine } from "./ui/clash-line.tsx";

const HOUR_MS = 3_600_000;

type LaneBlock = RsvpHorizonView["laneBlocks"][number];

/** The time that was asked for or proposed, for as long as that stands. */
function findRequestedHour(props: MeetingDayProps, target: LaneBlock): number | undefined {
  const { ask, startAt, proposedSlotLabel } = props.horizon;
  if (ask !== undefined && isAskUnderWay(ask)) {
    return target.startHour + (ask.startAt - startAt) / HOUR_MS;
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
  const nowHour = target.startHour + (clock.nowMs - horizon.startAt) / HOUR_MS;
  const isOpen = phase === "ahead" && rsvpStatus !== "declined";
  const isSlotAhead = suggestedSlot !== undefined && suggestedSlot.startHour >= nowHour;
  const startHour = movedTo ?? findRequestedHour(props, target) ?? target.startHour;
  return {
    phase,
    nowHour,
    startHour,
    canAsk: isOpen && horizon.askRoute !== undefined && !isAskOpen(horizon.ask),
    freeSlot: isOpen && isSlotAhead ? suggestedSlot : undefined,
    clash: startHour === target.startHour ? horizon.clash : findClashAt(horizon, startHour),
  };
}

/** Says when the time in a question has passed, or when the reader is no longer free then. */
function PickedTimeNotice(
  props: Pick<MeetingDayProps, "horizon" | "calendars"> & {
    readonly hour: number;
    readonly hasPassed: boolean;
  },
) {
  const { horizon, hour, hasPassed } = props;
  if (hasPassed) {
    return (
      <ClashLine size="sm" color="var(--overlap)" label={`${formatHourOfDay(hour)} has passed`} />
    );
  }
  const clash = findClashAt(horizon, hour);
  if (clash === undefined) return null;
  const endHour = hour + measureMinutes(horizon) / 60;
  return (
    <ClashLine
      size="sm"
      color={findEventColor(clash, props.calendars)}
      {...describeClash(clash, { startHour: hour, endHour }, "ahead")}
    />
  );
}

interface MeetingQuestionProps extends MeetingDayProps {
  readonly target: LaneBlock;
  readonly route: NonNullable<RsvpHorizonView["askRoute"]>;
  readonly draft: MeetingDraft;
  readonly takesFocus: boolean;
  readonly onUpdate: (patch: Pick<Partial<MeetingDraft>, "text" | "withSignature">) => void;
  readonly onSent: () => void;
  readonly onCancel: () => void;
}

/** The question for the time that was picked, and what became of that time since. */
function MeetingQuestion(props: MeetingQuestionProps) {
  const { horizon, target, route, draft, askActions } = props;
  const startAt = toStartAt(horizon, target.startHour, draft.hour);
  const hasPassed = startAt <= props.clock.nowMs;
  const send = async (withSignature: boolean | undefined) => {
    const wasTaken = await askActions.onAsk({
      sendId: draft.sendId,
      inviteId: horizon.inviteId,
      routeId: route.id,
      meetingStartAt: horizon.startAt,
      organizerEmail: horizon.organizerEmail,
      startAt,
      subject: `Another time for ${horizon.title}?`,
      body: draft.text,
      withSignature,
    });
    if (wasTaken) props.onSent();
  };
  return (
    <AskOrganizerCard
      route={route}
      organizerName={horizon.organizerName ?? horizon.organizerEmail ?? ""}
      draft={draft}
      takesFocus={props.takesFocus}
      allowSend={askActions.allowSend}
      hasTimePassed={hasPassed}
      timeNotice={
        <PickedTimeNotice
          horizon={horizon}
          calendars={props.calendars}
          hour={draft.hour}
          hasPassed={hasPassed}
        />
      }
      onUpdate={props.onUpdate}
      onSend={send}
      onCancel={props.onCancel}
    />
  );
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

/** The day around a meeting, where it can be moved to a free time to ask the organiser for it. */
export function MeetingDay(props: MeetingDayProps) {
  const { horizon } = props;
  const { askRoute } = horizon;
  const isWaiting = isAskOpen(horizon.ask);
  const { triedHour, tryHour } = useTriedHour(horizon.startAt);
  const [hasStarted, setHasStarted] = useState(false);
  const { draft: savedDraft, ...question } = useMeetingDraft(horizon);
  const draft = isWaiting || askRoute === undefined ? undefined : savedDraft;
  const movedTo = isWaiting ? undefined : (draft?.hour ?? triedHour);
  const dayRef = useRef<HTMLDivElement>(null);
  const moveFocus = useNextFocus(dayRef);

  const target = horizon.laneBlocks.find((block) => block.isTarget);
  if (target === undefined) return null;
  const isDeclined = props.rsvpStatus === "declined";
  const { phase, canAsk, ...place } = placeMeeting(props, target, movedTo);
  const stopAsking = (sendId: string) => {
    question.clear(sendId);
    tryHour(undefined);
  };
  const moveTo = (hour: number) => tryHour(hour === target.startHour ? undefined : hour);
  const askAbout = (hour: number) => {
    const hours = { from: target.startHour, to: hour };
    question.start(hour, writeQuestion(horizon, hours, props.clock.useUtc));
    setHasStarted(true);
  };

  return (
    <div ref={dayRef} tabIndex={-1} className="outline-none">
      <MeetingDayStrip
        horizon={horizon}
        calendars={props.calendars}
        isDeclined={isDeclined}
        onMove={canAsk && draft === undefined ? moveTo : undefined}
        onPickFree={(hour) => {
          moveTo(hour);
          moveFocus("line");
        }}
        {...place}
      />
      {(isWaiting || (phase !== "over" && !isDeclined)) && (
        <div data-day-line className="mt-2.5 empty:hidden">
          {draft !== undefined && askRoute !== undefined ? (
            <MeetingQuestion
              {...props}
              target={target}
              route={askRoute}
              draft={draft}
              takesFocus={hasStarted}
              onUpdate={question.update}
              onSent={() => {
                stopAsking(draft.sendId);
                moveFocus("line");
              }}
              onCancel={() => {
                stopAsking(draft.sendId);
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
              freeHour={place.freeSlot?.startHour}
              onStartAsking={askAbout}
              onTakenBack={() => moveFocus("strip")}
            />
          )}
        </div>
      )}
    </div>
  );
}
