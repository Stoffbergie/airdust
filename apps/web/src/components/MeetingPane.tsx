import { formatDayLabel } from "@airdust/shared/inboxTime";

import { findEventColor, type ShownCalendars } from "../lib/calendarColors.ts";
import { describeClash, describeCountdown, findMeetingPhase } from "../lib/meetingTimes.ts";
import { type Clock, useClock } from "../lib/useClock.ts";
import type { InboxItem, RsvpHorizonView, RsvpStatus } from "../lib/workspaceTypes.ts";
import { MeetingDayStrip } from "./MeetingDayStrip.tsx";
import { MeetingHeader, type MeetingTriage } from "./MeetingHeader.tsx";
import { MeetingPeople } from "./MeetingPeople.tsx";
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

/** Only sample events can be moved here. */
function findWayOut(horizon: RsvpHorizonView, rsvpStatus: RsvpStatus, onChangeRsvp: ChangeRsvp) {
  const slot = horizon.suggestedSlot?.label;
  if (horizon.rsvpCapability !== "teams_native" || slot === undefined) return undefined;
  if (rsvpStatus === "proposed") return { label: "Undo", onClick: () => onChangeRsvp("pending") };
  return { label: `Propose ${slot}`, onClick: () => onChangeRsvp("proposed", slot) };
}

function MeetingDay(props: MeetingBodyProps & { horizon: RsvpHorizonView; nowMs: number }) {
  const { horizon, rsvpStatus, nowMs } = props;
  const target = horizon.laneBlocks.find((block) => block.isTarget);
  if (target === undefined) return null;
  const phase = findMeetingPhase(horizon, nowMs);
  const { clash, suggestedSlot } = horizon;
  const isProposed = rsvpStatus === "proposed" && suggestedSlot !== undefined;
  const isDeclined = rsvpStatus === "declined";
  const nowHour = target.startHour + (nowMs - horizon.startAt) / 3_600_000;
  const isSlotAhead =
    phase === "ahead" && suggestedSlot !== undefined && suggestedSlot.startHour >= nowHour;
  const meeting = {
    startHour: target.startHour,
    endHour: target.startHour + target.durationMinutes / 60,
  };
  return (
    <>
      <MeetingDayStrip
        horizon={horizon}
        calendars={props.calendars}
        nowMs={nowMs}
        startHour={isProposed ? suggestedSlot.startHour : target.startHour}
        clash={isProposed ? undefined : clash}
        isDeclined={isDeclined}
        freeSlot={isDeclined || !isSlotAhead ? undefined : suggestedSlot}
      />
      {clash !== undefined && phase !== "over" && !isDeclined && (
        <div className="mt-2.5">
          <ClashLine
            color={isProposed ? undefined : findEventColor(clash, props.calendars)}
            {...(isProposed
              ? { label: `Proposed ${suggestedSlot.label}` }
              : describeClash(clash, meeting, phase))}
            wayOut={isSlotAhead ? findWayOut(horizon, rsvpStatus, props.onChangeRsvp) : undefined}
          />
        </div>
      )}
    </>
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
    </main>
  );
}
