import { useEffect, useRef, useState } from "react";

import { findEventColor, type ShownCalendars } from "../lib/calendarColors.ts";
import {
  describeAsk,
  findClashAt,
  isAskUnderWay,
  nameOrganizer,
  toStartAt,
  writeQuestion,
} from "../lib/meetingAsk.ts";
import {
  describeClash,
  findMeetingPhase,
  formatHourOfDay,
  type MeetingPhase,
  readStartHour,
} from "../lib/meetingTimes.ts";
import type { Clock } from "../lib/useClock.ts";
import type { MeetingQuestion } from "../lib/workspaceActionHelpers.ts";
import type { RsvpHorizonView, RsvpStatus } from "../lib/workspaceTypes.ts";
import { AskOrganizerCard } from "./AskOrganizerCard.tsx";
import { MeetingDayStrip } from "./MeetingDayStrip.tsx";
import { ClashLine } from "./ui/clash-line.tsx";

const HOUR_MS = 3_600_000;

type LaneBlock = RsvpHorizonView["laneBlocks"][number];

/** Sends a question to the organiser, and takes it back. */
export interface AskActions {
  readonly allowSend: boolean;
  readonly onAsk: (question: MeetingQuestion) => Promise<boolean>;
  readonly onTakeBackAsk: (inviteId: string, outboxId: string) => Promise<void>;
}

interface MeetingDayProps {
  readonly horizon: RsvpHorizonView;
  readonly clock: Clock;
  readonly calendars: ShownCalendars;
  readonly rsvpStatus: RsvpStatus;
  readonly onChangeRsvp: (status: RsvpStatus) => void;
  readonly askActions: AskActions;
}

function AskedLine(props: {
  readonly horizon: RsvpHorizonView;
  readonly ask: NonNullable<RsvpHorizonView["ask"]>;
  readonly time: string;
  readonly onTakeBack: () => void;
}) {
  const { ask, onTakeBack } = props;
  const canTakeBack = ask.state === "waiting" || ask.state === "held";
  return (
    <ClashLine
      color={isAskUnderWay(ask) ? undefined : "var(--overlap)"}
      label={describeAsk(ask.state, nameOrganizer(props.horizon), props.time)}
      wayOut={canTakeBack ? { label: "Undo", onClick: onTakeBack } : undefined}
    />
  );
}

interface DayLineProps extends MeetingDayProps {
  readonly target: LaneBlock;
  readonly phase: MeetingPhase;
  /** Where the person moved the meeting to, to see how that would be. */
  readonly movedTo: number | undefined;
  /** The free time to ask for when the person has not picked one. */
  readonly freeHour: number | undefined;
  readonly onStartAsking: (hour: number) => void;
}

/** The one line under the strip: how the picked time fits, what was asked, or what clashes. */
function DayLine(props: DayLineProps) {
  const { horizon, target, movedTo, freeHour, askActions } = props;
  const askFor = (hour: number | undefined) =>
    hour === undefined || horizon.askRoute === undefined
      ? undefined
      : {
          label: `Ask ${nameOrganizer(horizon)} for ${formatHourOfDay(hour)}`,
          onClick: () => props.onStartAsking(hour),
        };
  const { ask } = horizon;
  if (movedTo === undefined && ask !== undefined) {
    return (
      <AskedLine
        horizon={horizon}
        ask={ask}
        time={formatHourOfDay(target.startHour + (ask.startAt - horizon.startAt) / HOUR_MS)}
        onTakeBack={() => void askActions.onTakeBackAsk(horizon.inviteId, ask.outboxId)}
      />
    );
  }
  if (movedTo === undefined && props.rsvpStatus === "proposed") {
    return (
      <ClashLine
        label={`Proposed ${horizon.proposedSlotLabel ?? "another time"}`}
        wayOut={{ label: "Undo", onClick: () => props.onChangeRsvp("pending") }}
      />
    );
  }
  const startHour = movedTo ?? target.startHour;
  const clash =
    movedTo === undefined ? horizon.clash : findClashAt(horizon, movedTo, target.durationMinutes);
  if (clash === undefined) {
    if (movedTo === undefined) return null;
    return <ClashLine label="You’re free then" wayOut={askFor(movedTo)} />;
  }
  const endHour = startHour + target.durationMinutes / 60;
  return (
    <ClashLine
      color={findEventColor(clash, props.calendars)}
      {...describeClash(clash, { startHour, endHour }, props.phase)}
      wayOut={askFor(freeHour)}
    />
  );
}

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
    canAsk: isOpen && horizon.askRoute !== undefined,
    freeSlot: isOpen && isSlotAhead ? suggestedSlot : undefined,
    clash:
      startHour === target.startHour
        ? horizon.clash
        : findClashAt(horizon, startHour, target.durationMinutes),
  };
}

/** The day around a meeting, where it can be moved to a free time to ask the organiser for it. */
export function MeetingDay(props: MeetingDayProps) {
  const { horizon, askActions } = props;
  const [movedTo, setMovedTo] = useState<number | undefined>();
  const [isAsking, setIsAsking] = useState(false);
  const lineRef = useRef<HTMLDivElement>(null);
  const hasAsked = useRef(false);
  useEffect(() => {
    if (isAsking) hasAsked.current = true;
    else if (hasAsked.current) lineRef.current?.querySelector("button")?.focus();
  }, [isAsking]);

  const target = horizon.laneBlocks.find((block) => block.isTarget);
  if (target === undefined) return null;
  const { askRoute } = horizon;
  const isDeclined = props.rsvpStatus === "declined";
  const { phase, canAsk, ...place } = placeMeeting(props, target, movedTo);
  const stopAsking = () => {
    setIsAsking(false);
    setMovedTo(undefined);
  };
  const moveTo = (hour: number) => setMovedTo(hour === target.startHour ? undefined : hour);
  const askAbout = (hour: number) => {
    setMovedTo(hour);
    setIsAsking(true);
  };
  const isWriting = isAsking && askRoute !== undefined && movedTo !== undefined;

  return (
    <>
      <MeetingDayStrip
        horizon={horizon}
        calendars={props.calendars}
        isDeclined={isDeclined}
        onMove={canAsk && !isWriting ? moveTo : undefined}
        {...place}
      />
      {phase !== "over" && !isDeclined && (
        <div ref={lineRef} className="mt-2.5 empty:hidden">
          {isWriting ? (
            <AskOrganizerCard
              route={askRoute}
              organizerName={horizon.organizerName ?? horizon.organizerEmail ?? ""}
              question={writeQuestion(
                horizon,
                { from: target.startHour, to: movedTo },
                props.clock.useUtc,
              )}
              allowSend={askActions.allowSend}
              onSend={async (body, sendId) => {
                const wasTaken = await askActions.onAsk({
                  sendId,
                  inviteId: horizon.inviteId,
                  routeId: askRoute.id,
                  startAt: toStartAt(horizon, target.startHour, movedTo),
                  subject: `Another time for ${horizon.title}?`,
                  body,
                });
                if (wasTaken) stopAsking();
                return wasTaken;
              }}
              onCancel={stopAsking}
            />
          ) : (
            <DayLine
              {...props}
              target={target}
              phase={phase}
              movedTo={movedTo}
              freeHour={place.freeSlot?.startHour}
              onStartAsking={askAbout}
            />
          )}
        </div>
      )}
    </>
  );
}
