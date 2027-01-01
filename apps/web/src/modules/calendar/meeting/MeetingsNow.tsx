import type { MeetingNowView } from "@airdust/contracts";
import { findCallApp } from "@airdust/shared/calendar/calendarLinks";

import { type Clock, useClock } from "../../../ui/behaviour/useClock.ts";
import { ActionButton } from "../../../ui/controls/action-button.tsx";
import { Icon } from "../../../ui/icons/icon.tsx";
import { SourceBrandIcon } from "../../../ui/icons/source-brand-icon.tsx";
import { useLiveCall } from "../../calls/liveCall.ts";
import { isSameCall, openCallLobby } from "../../calls/lobby/callLobby.ts";
import { describeMeetingNow } from "./meetingsNow.ts";

function MeetingNowRow(props: {
  readonly meeting: MeetingNowView;
  readonly clock: Clock;
  readonly onOpenEvent: (eventId: string) => void;
}) {
  const { meeting, clock, onOpenEvent } = props;
  const { eventId, title, joinUrl } = meeting;
  const { when, state, isDue } = describeMeetingNow(meeting, clock);
  const call = { eventId, title, joinUrl };
  const liveCall = useLiveCall();
  const isInIt = liveCall !== null && isSameCall(liveCall.lobby, call);
  const app = findCallApp(joinUrl);
  return (
    <li className="flex h-[52px] items-center gap-2.5 rounded-[8px] px-2.5 hover:bg-surface-hover">
      <button
        type="button"
        onClick={() => onOpenEvent(eventId)}
        className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 text-left"
      >
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[7px] bg-soft text-ink">
          {app === undefined ? (
            <Icon name="video" />
          ) : (
            <SourceBrandIcon kind={app} size={18} isBare />
          )}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5">
            <span className="truncate text-[13.5px] leading-[18px] font-semibold text-ink">
              {title}
            </span>
            <span className="shrink-0 text-[11.5px] leading-[17px] text-ink-muted tabular-nums">
              {when}
            </span>
          </span>
          <span className="mt-0.5 block truncate text-[12.5px] leading-[17px] text-ink-muted">
            {isInIt ? "You are in it" : state}
          </span>
        </span>
      </button>
      <ActionButton
        size="sm"
        tone={isDue && !isInIt ? "primary" : "soft"}
        onClick={() => openCallLobby(call)}
      >
        {isInIt ? "Open" : "Join"}
      </ActionButton>
    </li>
  );
}

/** The meetings that are on or about to start, above everything else in the Inbox. */
export function MeetingsNow(props: {
  readonly meetings: ReadonlyArray<MeetingNowView>;
  readonly fixedNowMs: number | undefined;
  readonly onOpenEvent: (eventId: string) => void;
}) {
  const clock = useClock(props.fixedNowMs);
  if (props.meetings.length === 0) return null;
  return (
    <section aria-label="Meetings now" className="shrink-0 px-2 pt-3">
      <h2 className="px-2.5 pb-1 text-[11.5px] leading-[17px] font-medium text-ink-muted">Now</h2>
      <ul>
        {props.meetings.map((meeting) => (
          <MeetingNowRow
            key={meeting.eventId}
            meeting={meeting}
            clock={clock}
            onOpenEvent={props.onOpenEvent}
          />
        ))}
      </ul>
    </section>
  );
}
