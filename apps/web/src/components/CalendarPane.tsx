import type { CalendarEvent, MeetingRsvpAction } from "@teamdust/contracts";
import { formatDayHeading, formatMeetingRange } from "@teamdust/shared/timeWords";
import { ExternalLink, MessageSquare, Video } from "lucide-react";

import { openExternalLink } from "../lib/external.ts";
import { useNowMillis } from "../lib/useNow.ts";

interface CalendarPaneProps {
  readonly events: ReadonlyArray<CalendarEvent>;
  readonly onRsvp: (eventId: string, action: MeetingRsvpAction) => Promise<void>;
  readonly onOpenMeetingChat: (conversationId: string) => void;
}

const RESPONSE_LABEL: Record<CalendarEvent["responseStatus"], string> = {
  accepted: "Accepted",
  tentative: "Maybe",
  declined: "Declined",
  notResponded: "Awaiting reply",
  organizer: "Organiser",
};

export function CalendarPane({ events, onRsvp, onOpenMeetingChat }: CalendarPaneProps) {
  const nowMillis = useNowMillis();
  const grouped = new Map<string, Array<CalendarEvent>>();
  for (const event of events) {
    const day = formatDayHeading(event.startAt, nowMillis) || "Upcoming";
    const bucket = grouped.get(day) ?? [];
    bucket.push(event);
    grouped.set(day, bucket);
  }

  return (
    <section className="flex flex-1 flex-col bg-[var(--ground)]">
      <header className="flex items-center justify-between border-b border-[var(--hairline)] px-6 py-4">
        <h1 className="text-[18px] font-semibold tracking-tight text-[var(--fg)]">Calendar</h1>
        <span className="text-[12.5px] text-[var(--muted)]">
          {events.length} upcoming {events.length === 1 ? "meeting" : "meetings"}
        </span>
      </header>

      <div className="flex-1 overflow-y-auto px-6 py-5">
        {events.length === 0 ? (
          <p className="py-12 text-center text-[13.5px] text-[var(--muted)]">
            No upcoming meetings scheduled.
          </p>
        ) : (
          <div className="mx-auto max-w-2xl space-y-6">
            {[...grouped.entries()].map(([dayLabel, dayEvents]) => (
              <div key={dayLabel}>
                <h2 className="mb-2.5 text-[12px] font-semibold tracking-wider text-[var(--muted)] uppercase">
                  {dayLabel}
                </h2>
                <div className="space-y-2.5">
                  {dayEvents.map((event) => (
                    <article
                      key={event.id}
                      className="rounded-lg border border-[var(--hairline-strong)] bg-[var(--faint)] p-4"
                    >
                      <div className="flex items-start justify-between gap-4">
                        <div className="min-w-0">
                          <h3 className="text-[15px] font-semibold text-[var(--fg)]">
                            {event.subject}
                          </h3>
                          <p className="mt-0.5 text-[13px] text-[var(--secondary)]">
                            {formatMeetingRange(event.startAt, event.endAt)} · {event.organizerName}
                          </p>
                          {event.location ? (
                            <p className="mt-0.5 text-[12px] text-[var(--muted)]">
                              {event.location}
                            </p>
                          ) : null}
                        </div>

                        <div className="flex shrink-0 items-center gap-2">
                          {event.conversationId ? (
                            <button
                              type="button"
                              onClick={() => onOpenMeetingChat(event.conversationId!)}
                              className="inline-flex items-center gap-1.5 rounded-md border border-[var(--hairline-strong)] bg-[var(--ground)] px-2.5 py-1.5 text-[12.5px] font-medium text-[var(--fg-read)] hover:bg-[var(--soft)]"
                            >
                              <MessageSquare className="size-3.5" />
                              Chat
                            </button>
                          ) : null}
                          {event.joinUrl ? (
                            <button
                              type="button"
                              onClick={() => void openExternalLink(event.joinUrl!)}
                              className="inline-flex items-center gap-1.5 rounded-md bg-[var(--accent)] px-3 py-1.5 text-[12.5px] font-medium text-white hover:opacity-90"
                            >
                              <Video className="size-3.5" />
                              Join
                              <ExternalLink className="size-3" />
                            </button>
                          ) : null}
                        </div>
                      </div>

                      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--hairline)] pt-2.5">
                        <span className="text-[12px] text-[var(--muted)]">
                          {RESPONSE_LABEL[event.responseStatus]}
                          {event.attendees.length > 0 ? ` · ${event.attendees.length} invited` : ""}
                        </span>

                        {event.responseStatus !== "organizer" ? (
                          <div className="flex items-center gap-1">
                            {(
                              [
                                { action: "accept", label: "Accept", state: "accepted" },
                                { action: "tentative", label: "Maybe", state: "tentative" },
                                { action: "decline", label: "Decline", state: "declined" },
                              ] as const
                            ).map((choice) => {
                              const active = event.responseStatus === choice.state;
                              return (
                                <button
                                  key={choice.action}
                                  type="button"
                                  onClick={() => void onRsvp(event.id, choice.action)}
                                  className={`rounded-md px-2.5 py-1 text-[12px] transition-colors ${
                                    active
                                      ? "bg-[var(--open)] font-medium text-[var(--fg)]"
                                      : "text-[var(--muted)] hover:bg-[var(--soft)] hover:text-[var(--fg)]"
                                  }`}
                                >
                                  {choice.label}
                                </button>
                              );
                            })}
                          </div>
                        ) : null}
                      </div>
                    </article>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
