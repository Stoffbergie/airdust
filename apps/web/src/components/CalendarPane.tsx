import { ArrowUpRightIcon, MessageSquareIcon, VideoIcon } from "lucide-react";

import type { CalendarEvent, MeetingRsvpAction } from "@teamdust/contracts";

import {
  dayKey,
  formatClock,
  formatDayLine,
  formatDuration,
  formatStartsSoon,
} from "../lib/dayWords.ts";
import { openExternalLink } from "../lib/external.ts";
import { useNowMillis } from "../lib/useNow.ts";
import { Button } from "./ui/button.tsx";
import { SMALL_ICON } from "./ui/icons.tsx";
import { PaneHeader } from "./ui/pane-header.tsx";

interface CalendarPaneProps {
  readonly events: ReadonlyArray<CalendarEvent>;
  readonly sidebarCollapsed: boolean;
  readonly onToggleSidebar: () => void;
  readonly onRsvp: (eventId: string, action: MeetingRsvpAction) => Promise<void>;
  readonly onOpenMeetingChat: (conversationId: string) => void;
  readonly onJoinMeeting: (event: CalendarEvent) => void;
}

const RSVP_OPTIONS: ReadonlyArray<{
  readonly action: MeetingRsvpAction;
  readonly label: string;
  readonly match: CalendarEvent["responseStatus"];
}> = [
  { action: "accept", label: "Accept", match: "accepted" },
  { action: "tentative", label: "Maybe", match: "tentative" },
  { action: "decline", label: "Decline", match: "declined" },
];

const LONG_DATE_FMT = new Intl.DateTimeFormat("en-US", {
  weekday: "long",
  month: "long",
  day: "numeric",
});

interface AgendaDay {
  readonly key: string;
  readonly heading: string;
  readonly date: string;
  readonly events: Array<CalendarEvent>;
}

function groupByDay(events: ReadonlyArray<CalendarEvent>, nowMillis: number): Array<AgendaDay> {
  const days: Array<AgendaDay> = [];
  for (const event of events) {
    const key = dayKey(event.startAt);
    const current = days[days.length - 1];
    if (current !== undefined && current.key === key) {
      current.events.push(event);
    } else {
      const heading = formatDayLine(event.startAt, nowMillis);
      const date = LONG_DATE_FMT.format(Date.parse(event.startAt));
      days.push({ key, heading, date: heading === date ? "" : date, events: [event] });
    }
  }
  return days;
}

function AgendaRow({
  event,
  nowMillis,
  onRsvp,
  onOpenMeetingChat,
  onJoinMeeting,
}: {
  readonly event: CalendarEvent;
  readonly nowMillis: number;
  readonly onRsvp: (eventId: string, action: MeetingRsvpAction) => Promise<void>;
  readonly onOpenMeetingChat: (conversationId: string) => void;
  readonly onJoinMeeting: (event: CalendarEvent) => void;
}) {
  const startsSoon = formatStartsSoon(event.startAt, event.endAt, nowMillis);
  const declined = event.responseStatus === "declined";
  const { conversationId, joinUrl } = event;
  const invited = event.attendees.length;
  const details = [
    event.organizerName,
    event.location,
    invited > 0 ? `${invited} invited` : null,
  ].filter((part): part is string => part !== null && part.length > 0);

  return (
    <li
      data-agenda-row
      className="flex flex-wrap items-center gap-x-5 gap-y-2.5 border-b border-hairline py-3.5"
    >
      <div className="flex w-22 shrink-0 flex-col">
        <span className={`text-ui font-medium tabular ${declined ? "text-muted" : "text-fg"}`}>
          {event.isAllDay ? "All day" : formatClock(event.startAt)}
        </span>
        {startsSoon !== null ? (
          <span className="text-meta font-medium text-fg tabular">{startsSoon}</span>
        ) : (
          <span className="text-meta text-secondary tabular">
            {event.isAllDay ? "" : formatDuration(event.startAt, event.endAt)}
          </span>
        )}
      </div>

      <div className="flex min-w-56 flex-1 flex-col">
        <h3
          className={`truncate text-ui font-semibold select-text ${
            declined ? "text-muted line-through" : "text-fg"
          }`}
        >
          {event.subject}
        </h3>
        <p className="truncate text-label text-secondary">{details.join(" · ")}</p>
      </div>

      <div className="flex shrink-0 items-center gap-2">
        {event.responseStatus === "organizer" ? (
          <span className="pr-1 text-label text-secondary">You’re organising</span>
        ) : (
          <div
            role="group"
            aria-label={`Respond to ${event.subject}`}
            className="flex items-center rounded-button p-0.5 ring-1 ring-hairline-strong ring-inset"
          >
            {RSVP_OPTIONS.map((option) => {
              const chosen = event.responseStatus === option.match;
              return (
                <button
                  key={option.action}
                  type="button"
                  aria-pressed={chosen}
                  onClick={() => void onRsvp(event.id, option.action)}
                  className={`flex h-6 items-center rounded-segment px-2.5 text-label focus-inset transition-[scale,background-color,color] duration-120 ease-(--ease-out-quick) active:[scale:var(--motion-press-scale)] ${
                    chosen ? "bg-chip font-medium text-fg" : "text-secondary hover:text-fg"
                  }`}
                >
                  {option.label}
                </button>
              );
            })}
          </div>
        )}

        {conversationId !== null ? (
          <Button tone="plain" size="small" onClick={() => onOpenMeetingChat(conversationId)}>
            <MessageSquareIcon {...SMALL_ICON} />
            Chat
          </Button>
        ) : null}

        {joinUrl !== null ? (
          <>
            <Button
              tone={startsSoon !== null ? "main" : "soft"}
              size="small"
              className="px-3"
              onClick={() => onJoinMeeting(event)}
            >
              <VideoIcon {...SMALL_ICON} />
              Join
            </Button>
            <Button
              tone="plain"
              size="small"
              aria-label="Open meeting in browser"
              title="Open meeting in browser"
              className="px-2"
              onClick={() => void openExternalLink(joinUrl)}
            >
              <ArrowUpRightIcon {...SMALL_ICON} />
            </Button>
          </>
        ) : null}
      </div>
    </li>
  );
}

export function CalendarPane({
  events,
  sidebarCollapsed,
  onToggleSidebar,
  onRsvp,
  onOpenMeetingChat,
  onJoinMeeting,
}: CalendarPaneProps) {
  const nowMillis = useNowMillis();
  const days = groupByDay(events, nowMillis);

  return (
    <main className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
      <PaneHeader title="Calendar" onShowSidebar={sidebarCollapsed ? onToggleSidebar : undefined} />

      <div className="min-h-0 flex-1 overflow-y-auto px-reader pb-10">
        {days.length === 0 ? (
          <p className="pt-5 text-ui text-secondary">No meetings in the next 7 days.</p>
        ) : (
          <div className="max-w-[880px]">
            {days.map((day) => (
              <section key={day.key} aria-label={day.heading}>
                <h2 className="flex items-baseline gap-2 border-b border-hairline pt-6 pb-2 text-ui font-semibold text-fg">
                  {day.heading}
                  {day.date.length > 0 ? (
                    <span className="font-normal text-secondary">{day.date}</span>
                  ) : null}
                </h2>
                <ul>
                  {day.events.map((event) => (
                    <AgendaRow
                      key={event.id}
                      event={event}
                      nowMillis={nowMillis}
                      onRsvp={onRsvp}
                      onOpenMeetingChat={onOpenMeetingChat}
                      onJoinMeeting={onJoinMeeting}
                    />
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
      </div>
    </main>
  );
}
