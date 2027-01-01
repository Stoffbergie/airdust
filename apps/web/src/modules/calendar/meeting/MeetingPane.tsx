import { useState } from "react";

import type { MeetingNowView } from "@airdust/contracts";
import { formatDayLabel } from "@airdust/shared/inbox/inboxTime";

import { type Clock, useClock } from "../../../ui/behaviour/useClock.ts";
import { ActionButton } from "../../../ui/controls/action-button.tsx";
import type {
  InboxItem,
  JumpTo,
  RsvpHorizonView,
  RsvpStatus,
} from "../../../workspace/workspaceTypes.ts";
import type { ShownCalendars } from "../views/calendarColors.ts";
import { MeetingAnswers } from "./MeetingAnswers.tsx";
import { MeetingAnswerStatus } from "./MeetingAnswerStatus.tsx";
import { useMeetingCall } from "./meetingCall.ts";
import { MeetingDay } from "./MeetingDay.tsx";
import type { AskActions } from "./MeetingDayLine.tsx";
import { MeetingHeader, type MeetingTriage } from "./MeetingHeader.tsx";
import { MeetingPeople } from "./MeetingPeople.tsx";
import { MeetingRelated } from "./MeetingRelated.tsx";
import {
  describeCountdown,
  describeRealStart,
  findMeetingPhase,
  type MeetingPhase,
} from "./meetingTimes.ts";
import { useMeetingAnswer } from "./useMeetingAnswer.ts";

type ChangeRsvp = (status: RsvpStatus) => void;

interface MeetingBodyProps {
  readonly item: InboxItem;
  readonly calendars: ShownCalendars;
  readonly revision: number;
  readonly isLive: boolean;
  readonly allowSend: boolean;
  readonly allowCalendarChanges: boolean;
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
          tone="soft"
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

interface ReadMeetingProps extends MeetingBodyProps {
  readonly horizon: RsvpHorizonView;
  readonly clock: Clock;
  readonly call: MeetingNowView["call"];
  readonly phase: MeetingPhase;
}

function MeetingBody(props: ReadMeetingProps) {
  const { horizon, clock, call, phase, isLive } = props;
  const { nowMs, useUtc } = clock;
  const realStart = describeRealStart(horizon, clock, call);
  const currentRsvp = isLive ? horizon.rsvpStatus : props.rsvpStatus;
  const switchesKey = `${props.allowSend}:${props.allowCalendarChanges}`;
  const answerControl = useMeetingAnswer(horizon.eventId, props.revision, isLive, switchesKey);
  return (
    <div className="@container flex-1 overflow-y-auto px-6 pt-[30px] pb-10">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          <h1 className="font-display text-[40px] leading-[44px] font-bold tracking-[-0.03em] text-ink">
            {describeCountdown(horizon, clock, call)}
          </h1>
          <p className="mt-1.5 text-[15px] leading-[22px] text-ink-muted">
            {realStart ?? `${formatDayLabel(horizon.startAt, nowMs, useUtc)}, ${horizon.timeRange}`}
          </p>
        </div>
        <MeetingAnswers
          horizon={horizon}
          isLive={isLive}
          rsvpStatus={currentRsvp}
          control={answerControl}
          mayAnswerInCalendar={props.allowSend && props.allowCalendarChanges}
          onChangeRsvp={props.onChangeRsvp}
          onAnswerInCalendar={props.onAnswerInCalendar}
        />
      </div>
      <MeetingAnswerStatus
        eventId={horizon.eventId}
        isLive={isLive}
        control={answerControl}
        onAnswerInCalendar={props.onAnswerInCalendar}
      />
      <MeetingDay
        horizon={horizon}
        clock={clock}
        phase={phase}
        calendars={props.calendars}
        rsvpStatus={currentRsvp}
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
          {phase !== "over" && (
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
  const call = useMeetingCall(horizon);
  const phase = horizon === null ? "ahead" : findMeetingPhase(horizon, clock.nowMs, call);
  return (
    <main className="airdust-sheet-canvas flex min-w-0 flex-col overflow-hidden">
      <MeetingHeader
        item={item}
        horizon={horizon}
        phase={phase}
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
        <MeetingBody
          key={item.id}
          {...props}
          horizon={horizon}
          clock={clock}
          call={call}
          phase={phase}
        />
      )}
    </main>
  );
}
