import type { CalendarEvent, MeetingRsvpAction } from "@teamdust/contracts";
import { formatDayHeading, formatMeetingRange } from "@teamdust/shared/timeWords";
import {
  CalendarIcon,
  CommandIcon,
  ExternalLinkIcon,
  MessageSquareIcon,
  VideoIcon,
} from "lucide-react";

import { openExternalLink } from "../lib/external.ts";
import { useNowMillis } from "../lib/useNow.ts";
import { Button } from "./ui/button.tsx";
import { IconButton } from "./ui/icon-button.tsx";
import { ICON, SidebarToggleGlyph } from "./ui/icons.tsx";

interface CalendarPaneProps {
  readonly events: ReadonlyArray<CalendarEvent>;
  readonly sidebarCollapsed: boolean;
  readonly onToggleSidebar: () => void;
  readonly onOpenPalette: () => void;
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

export function CalendarPane({
  events,
  sidebarCollapsed,
  onToggleSidebar,
  onOpenPalette,
  onRsvp,
  onOpenMeetingChat,
  onJoinMeeting,
}: CalendarPaneProps) {
  const nowMillis = useNowMillis();
  const isDesktop = typeof window !== "undefined" && window.teamdustDesktop !== undefined;
  const groups = new Map<string, Array<CalendarEvent>>();
  for (const event of events) {
    const heading = formatDayHeading(event.startAt, nowMillis);
    const list = groups.get(heading) ?? [];
    list.push(event);
    groups.set(heading, list);
  }

  return (
    <main className="reader-ground relative flex min-w-0 flex-1 flex-col overflow-hidden">
      <div className="app-drag flex h-topline shrink-0 items-center justify-between px-actions pt-topline-pad">
        <div className="flex items-center gap-3.5">
          {sidebarCollapsed ? (
            <>
              {isDesktop ? (
                <span className="h-3 w-window-buttons shrink-0" aria-hidden="true" />
              ) : null}
              <IconButton label="Show sidebar" onClick={onToggleSidebar}>
                <SidebarToggleGlyph />
              </IconButton>
            </>
          ) : null}
        </div>
        <IconButton label="Command palette (Cmd+K)" onClick={onOpenPalette}>
          <CommandIcon {...ICON} />
        </IconButton>
      </div>

      <div className="flex-1 overflow-y-auto px-reader pt-2 pb-10">
        <div className="max-w-2xl">
          <header className="pb-6">
            <h1 className="text-subject text-fg">Calendar</h1>
            <p className="mt-0.5 tabular text-meta text-secondary">
              {events.length} upcoming {events.length === 1 ? "meeting" : "meetings"}
            </p>
          </header>

          {events.length === 0 ? (
            <p className="text-body text-secondary">No upcoming meetings in the next 7 days.</p>
          ) : (
            <div className="space-y-7">
              {Array.from(groups.entries()).map(([heading, dayEvents]) => (
                <section key={heading}>
                  <h2 className="mb-3 text-type-label uppercase text-muted">{heading}</h2>
                  <div className="space-y-3">
                    {dayEvents.map((event) => {
                      let statusLabel = "Awaiting reply";
                      if (event.responseStatus === "organizer") statusLabel = "Organiser";
                      else if (event.responseStatus === "accepted") statusLabel = "Accepted";
                      else if (event.responseStatus === "tentative") statusLabel = "Tentative";
                      else if (event.responseStatus === "declined") statusLabel = "Declined";

                      return (
                        <article
                          key={event.id}
                          className="flex flex-wrap items-start gap-3 rounded-row bg-soft py-3.5 pr-3.5 pl-4"
                        >
                          <CalendarIcon
                            {...ICON}
                            className="mt-0.5 shrink-0 text-icon"
                            aria-hidden="true"
                          />
                          <div className="flex min-w-48 flex-1 flex-col">
                            <p className="select-text font-medium text-fg">{event.subject}</p>
                            <p className="tabular mt-0.5 select-text text-ui text-fg-body">
                              {formatMeetingRange(event.startAt, event.endAt)}
                            </p>
                            <p className="mt-0.5 text-label text-secondary">
                              {event.organizerName}
                              {event.location ? ` · ${event.location}` : ""} · {statusLabel} ·{" "}
                              {event.attendees.length} invited
                            </p>

                            {event.responseStatus !== "organizer" ? (
                              <div
                                role="group"
                                aria-label="Respond to meeting"
                                className="mt-3 flex flex-wrap items-center gap-1.5"
                              >
                                {RSVP_OPTIONS.map((opt) => {
                                  const selected = event.responseStatus === opt.match;
                                  return (
                                    <button
                                      key={opt.action}
                                      type="button"
                                      aria-pressed={selected}
                                      onClick={() => void onRsvp(event.id, opt.action)}
                                      className={`flex h-chip items-center rounded-full px-3 text-label transition-[scale,background-color,color] duration-120 ease-(--ease-out-quick) active:[scale:var(--motion-press-scale)] ${
                                        selected
                                          ? "bg-popover-chosen font-medium text-fg ring-1 ring-inset ring-pill-border"
                                          : "bg-chip text-fg-read hover:text-fg"
                                      }`}
                                    >
                                      {opt.label}
                                    </button>
                                  );
                                })}
                              </div>
                            ) : null}
                          </div>

                          <div className="flex shrink-0 items-center gap-1.5">
                            {event.conversationId ? (
                              <Button
                                tone="plain"
                                onClick={() => onOpenMeetingChat(event.conversationId as string)}
                                className="h-header-button px-3 text-label"
                              >
                                <MessageSquareIcon size={14} strokeWidth={2.2} />
                                Chat
                              </Button>
                            ) : null}
                            {event.joinUrl ? (
                              <>
                                <Button
                                  tone="main"
                                  onClick={() => onJoinMeeting(event)}
                                  className="h-header-button px-3 text-label"
                                >
                                  <VideoIcon size={13} strokeWidth={2.2} />
                                  Join
                                </Button>
                                <IconButton
                                  label="Open meeting in browser"
                                  size="header"
                                  onClick={() => void openExternalLink(event.joinUrl as string)}
                                >
                                  <ExternalLinkIcon size={13} strokeWidth={2.2} />
                                </IconButton>
                              </>
                            ) : null}
                          </div>
                        </article>
                      );
                    })}
                  </div>
                </section>
              ))}
            </div>
          )}
        </div>
      </div>
    </main>
  );
}
