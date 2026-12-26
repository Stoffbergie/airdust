import { formatDayLabel } from "@airdust/shared/inboxTime";

import { findEventColor, type ShownCalendars } from "../lib/calendarColors.ts";
import {
  describeClash,
  describeCountdown,
  findMeetingPhase,
  readStartHour,
} from "../lib/meetingTimes.ts";
import { type Clock, useClock } from "../lib/useClock.ts";
import type { InboxItem, RsvpHorizonView, RsvpStatus } from "../lib/workspaceTypes.ts";
import { MeetingDayStrip } from "./MeetingDayStrip.tsx";
import { MeetingHeader, type MeetingTriage } from "./MeetingHeader.tsx";
import { MeetingPeople } from "./MeetingPeople.tsx";
import { ActionButton } from "./ui/action-button.tsx";
import { ClashLine } from "./ui/clash-line.tsx";

type ChangeRsvp = (status: RsvpStatus, proposedSlotLabel?: string) => void;

interface MeetingBodyProps {
  readonly item: InboxItem;
  readonly calendars: ShownCalendars;
  readonly rsvpStatus: RsvpStatus;
  readonly onChangeRsvp: ChangeRsvp;
  readonly onAnswerInCalendar: (eventId: string) => Promise<void>;
}

interface MeetingPaneProps extends MeetingBodyProps, MeetingTriage {
  readonly horizon: RsvpHorizonView | null;
  readonly fixedNowMs: number | undefined;
  /** Set once the calendar could not be read. */
  readonly onRetry: (() => void) | undefined;
  readonly onOpenCalendar: () => void;
}

const CHOICES = [
  { status: "accepted", label: "I’m going" },
  { status: "maybe", label: "Maybe" },
  { status: "declined", label: "Can’t" },
] as const;

const ANSWER_CLASS =
  "airdust-press h-9 cursor-pointer rounded-[10px] px-[13px] text-[14px] font-medium whitespace-nowrap";

function MeetingAnswers(props: {
  readonly horizon: RsvpHorizonView;
  readonly rsvpStatus: RsvpStatus;
  readonly onChangeRsvp: ChangeRsvp;
  readonly onAnswerInCalendar: (eventId: string) => Promise<void>;
}) {
  const { horizon, rsvpStatus } = props;
  if (horizon.rsvpCapability === "calendar_handoff") {
    return (
      <button
        type="button"
        onClick={() => void props.onAnswerInCalendar(horizon.eventId)}
        className={`${ANSWER_CLASS} bg-ink/7 text-ink hover:bg-ink/12`}
      >
        Answer in Calendar
      </button>
    );
  }
  if (horizon.rsvpCapability !== "teams_native") return null;
  return (
    <div role="group" aria-label="Your answer" className="flex shrink-0 gap-1">
      {CHOICES.map((choice) => {
        const isChosen = rsvpStatus === choice.status;
        return (
          <button
            key={choice.status}
            type="button"
            aria-pressed={isChosen}
            onClick={() => props.onChangeRsvp(isChosen ? "pending" : choice.status)}
            className={`${ANSWER_CLASS} ${
              isChosen
                ? "bg-ink/7 font-semibold text-ink"
                : "text-ink-secondary hover:bg-surface-hover hover:text-ink"
            }`}
          >
            {choice.label}
          </button>
        );
      })}
    </div>
  );
}

type MeetingDayProps = MeetingBodyProps & {
  readonly horizon: RsvpHorizonView;
  readonly nowMs: number;
};

type LaneBlock = RsvpHorizonView["laneBlocks"][number];

/** The free time to propose, while the meeting can still be moved there. */
function findFreeSlot({ horizon, rsvpStatus, nowMs }: MeetingDayProps, target: LaneBlock) {
  const { suggestedSlot } = horizon;
  const nowHour = target.startHour + (nowMs - horizon.startAt) / 3_600_000;
  const isAnswered = rsvpStatus === "declined" || rsvpStatus === "proposed";
  if (isAnswered || findMeetingPhase(horizon, nowMs) !== "ahead") return undefined;
  return suggestedSlot !== undefined && suggestedSlot.startHour >= nowHour
    ? suggestedSlot
    : undefined;
}

/** The line under the strip: what was proposed, or else what the meeting runs into. */
function DayLine(
  props: MeetingDayProps & {
    readonly target: LaneBlock;
    readonly freeSlot: RsvpHorizonView["suggestedSlot"];
  },
) {
  const { horizon, target, freeSlot, rsvpStatus, onChangeRsvp } = props;
  const phase = findMeetingPhase(horizon, props.nowMs);
  if (rsvpStatus === "proposed") {
    return (
      <ClashLine
        label={`Proposed ${horizon.proposedSlotLabel ?? "another time"}`}
        wayOut={{ label: "Undo", onClick: () => onChangeRsvp("pending") }}
      />
    );
  }
  const { clash } = horizon;
  if (clash === undefined || phase === "over" || rsvpStatus === "declined") return null;
  const meeting = {
    startHour: target.startHour,
    endHour: target.startHour + target.durationMinutes / 60,
  };
  const canPropose = horizon.rsvpCapability === "teams_native" && freeSlot !== undefined;
  return (
    <ClashLine
      color={findEventColor(clash, props.calendars)}
      {...describeClash(clash, meeting, phase)}
      wayOut={
        canPropose
          ? {
              label: `Propose ${freeSlot.label}`,
              onClick: () => onChangeRsvp("proposed", freeSlot.label),
            }
          : undefined
      }
    />
  );
}

function MeetingDay(props: MeetingDayProps) {
  const { horizon, rsvpStatus } = props;
  const target = horizon.laneBlocks.find((block) => block.isTarget);
  if (target === undefined) return null;
  const freeSlot = findFreeSlot(props, target);
  const proposed = rsvpStatus === "proposed" ? horizon.proposedSlotLabel : undefined;
  return (
    <>
      <MeetingDayStrip
        horizon={horizon}
        calendars={props.calendars}
        nowMs={props.nowMs}
        startHour={proposed === undefined ? target.startHour : readStartHour(proposed)}
        clash={rsvpStatus === "proposed" ? undefined : horizon.clash}
        isDeclined={rsvpStatus === "declined"}
        freeSlot={freeSlot}
      />
      <div className="mt-2.5 empty:hidden">
        <DayLine {...props} target={target} freeSlot={freeSlot} />
      </div>
    </>
  );
}

/** What the inbox row knows about a meeting, for when the calendar cannot be read. */
function UnreadMeeting(props: { readonly item: InboxItem; readonly onRetry: () => void }) {
  const { sender, title, snippet } = props.item;
  return (
    <div className="flex-1 overflow-y-auto px-6 pt-[30px] pb-10 text-[15px] leading-6 [overflow-wrap:anywhere] text-ink">
      <h1 className="font-display text-[28px] leading-[34px] font-bold tracking-[-0.02em]">
        {sender}
      </h1>
      <p className="mt-1.5 text-ink-muted">{title}</p>
      <p className="mt-6 max-w-[68ch] whitespace-pre-wrap empty:hidden">{snippet}</p>
      <div className="mt-8 flex flex-wrap items-center gap-x-3.5 gap-y-2 text-[14.5px]">
        <span role="status">The rest of this meeting could not be read.</span>
        <ActionButton tone="secondary" onClick={props.onRetry}>
          Try again
        </ActionButton>
      </div>
    </div>
  );
}

function MeetingBody(props: MeetingBodyProps & { horizon: RsvpHorizonView; clock: Clock }) {
  const { horizon, clock } = props;
  const { nowMs, useUtc } = clock;
  return (
    <div className="@container flex-1 overflow-y-auto px-6 pt-[30px] pb-10">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          <h1 className="font-display text-[40px] leading-[44px] font-bold tracking-[-0.03em] text-ink">
            {describeCountdown(horizon, clock)}
          </h1>
          <p className="mt-1.5 text-[15px] leading-[22px] text-ink-muted">
            {formatDayLabel(horizon.startAt, nowMs, useUtc)}, {horizon.timeRange}
          </p>
        </div>
        <MeetingAnswers
          horizon={horizon}
          rsvpStatus={props.rsvpStatus}
          onChangeRsvp={props.onChangeRsvp}
          onAnswerInCalendar={props.onAnswerInCalendar}
        />
      </div>
      <MeetingDay {...props} nowMs={nowMs} />
      <div className="mt-[26px] grid gap-x-11 gap-y-8 @[680px]:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <p className="max-w-[68ch] text-[15px] leading-6 [overflow-wrap:anywhere] whitespace-pre-wrap text-ink empty:hidden">
          {horizon.description}
        </p>
        <MeetingPeople horizon={horizon} ownAddress={props.item.account} />
      </div>
    </div>
  );
}

/** An invite in the inbox: how far away it is, the day around it, and who comes. */
export function MeetingPane(props: MeetingPaneProps) {
  const { item, horizon } = props;
  const clock = useClock(props.fixedNowMs);
  return (
    <main className="airdust-sheet-canvas flex min-w-0 flex-col overflow-hidden">
      <MeetingHeader
        item={item}
        horizon={horizon}
        phase={horizon === null ? "ahead" : findMeetingPhase(horizon, clock.nowMs)}
        triage={{
          onSettle: props.onSettle,
          onRestoreToInbox: props.onRestoreToInbox,
          onOpenSnooze: props.onOpenSnooze,
          onToggleFlag: props.onToggleFlag,
        }}
        onOpenCalendar={props.onOpenCalendar}
      />
      {horizon !== null && <MeetingBody key={item.id} {...props} horizon={horizon} clock={clock} />}
      {horizon === null && props.onRetry !== undefined && (
        <UnreadMeeting item={item} onRetry={props.onRetry} />
      )}
    </main>
  );
}
