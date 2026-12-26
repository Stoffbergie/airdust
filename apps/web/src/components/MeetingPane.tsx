import { useState } from "react";

import { formatDayLabel } from "@airdust/shared/inboxTime";

import type { ShownCalendars } from "../lib/calendarColors.ts";
import { describeCountdown, findMeetingPhase } from "../lib/meetingTimes.ts";
import type { JumpTo } from "../lib/paletteActions.ts";
import { type Clock, useClock } from "../lib/useClock.ts";
import type { InboxItem, RsvpHorizonView, RsvpStatus } from "../lib/workspaceTypes.ts";
import { MeetingDay } from "./MeetingDay.tsx";
import type { AskActions } from "./MeetingDayLine.tsx";
import { MeetingHeader, type MeetingTriage } from "./MeetingHeader.tsx";
import { MeetingPeople } from "./MeetingPeople.tsx";
import { MeetingRelated } from "./MeetingRelated.tsx";
import { ActionButton } from "./ui/action-button.tsx";

type ChangeRsvp = (status: RsvpStatus) => void;

interface MeetingBodyProps {
  readonly item: InboxItem;
  readonly calendars: ShownCalendars;
  readonly revision: number;
  readonly rsvpStatus: RsvpStatus;
  readonly onChangeRsvp: ChangeRsvp;
  readonly onAnswerInCalendar: (eventId: string) => Promise<void>;
  readonly askActions: AskActions;
  readonly onJumpTo: JumpTo;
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

/** What the inbox row knows about a meeting, for when the calendar cannot be read. */
function UnreadMeeting(props: {
  readonly item: InboxItem;
  readonly onRetry: (() => void) | undefined;
}) {
  const { item, onRetry } = props;
  const [hasRetried, setHasRetried] = useState(false);
  if (onRetry === undefined && !hasRetried) return null;
  return (
    <div className="flex-1 overflow-y-auto px-6 pt-[30px] pb-10 text-[15px] leading-6 [overflow-wrap:anywhere] text-ink">
      <h1 className="font-display text-[28px] leading-[34px] font-bold tracking-[-0.02em]">
        {item.sender}
      </h1>
      <p className="mt-1.5 text-ink-muted">{item.title}</p>
      <p className="mt-6 max-w-[68ch] whitespace-pre-wrap empty:hidden">{item.snippet}</p>
      <div className="mt-8 flex flex-wrap items-center gap-x-3.5 gap-y-2 text-[14.5px]">
        <span role="status">The rest of this meeting could not be read.</span>
        <ActionButton
          tone="secondary"
          onClick={() => {
            setHasRetried(true);
            onRetry?.();
          }}
        >
          {onRetry === undefined ? "Trying again…" : "Try again"}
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
      <MeetingDay
        horizon={horizon}
        clock={clock}
        calendars={props.calendars}
        rsvpStatus={props.rsvpStatus}
        onChangeRsvp={props.onChangeRsvp}
        askActions={props.askActions}
      />
      <div className="mt-[26px] grid gap-x-11 gap-y-8 @[680px]:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <div className="min-w-0 empty:hidden">
          {horizon.description !== "" && (
            <p className="max-w-[68ch] text-[15px] leading-6 [overflow-wrap:anywhere] whitespace-pre-wrap text-ink">
              {horizon.description}
            </p>
          )}
          {findMeetingPhase(horizon, clock.nowMs) !== "over" && (
            <MeetingRelated
              inviteId={horizon.inviteId}
              revision={props.revision}
              onJumpTo={props.onJumpTo}
            />
          )}
        </div>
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
      {horizon === null ? (
        <UnreadMeeting key={item.id} item={item} onRetry={props.onRetry} />
      ) : (
        <MeetingBody key={item.id} {...props} horizon={horizon} clock={clock} />
      )}
    </main>
  );
}
