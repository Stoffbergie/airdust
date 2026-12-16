import { AlertTriangle, ChevronLeft, ChevronRight, Search } from "lucide-react";
import { useState } from "react";

import { CALENDAR_EVENTS } from "../lib/mockAgentsData.ts";
import type { CalendarEventItem, RsvpStatus } from "../lib/workspaceTypes.ts";
import { CalendarSidebarPane } from "./CalendarSidebarPane.tsx";

interface CalendarAgendaViewProps {
  readonly rsvpStatus: RsvpStatus;
  readonly onOpenEventModal: () => void;
  readonly onOpenSearch: () => void;
  readonly onOpenInboxItem: (id: string) => void;
}

const HOURS = [8, 9, 10, 11, 12, 13, 14, 15, 16, 17];
const HOUR_HEIGHT = 84;

function eventToneClass(ev: CalendarEventItem, rsvpStatus: RsvpStatus): string {
  if (ev.id === "ev-arch") {
    if (rsvpStatus === "declined") {
      return "bg-[var(--ev-past-bg)] text-ink-muted line-through opacity-55";
    }
    if (rsvpStatus === "accepted" || rsvpStatus === "proposed") {
      return "bg-[var(--ev-work-bg)] text-[var(--ev-work-fg)]";
    }
    return "bg-[var(--sheet-canvas)] text-[var(--ev-work-fg)] shadow-[inset_0_0_0_1px_rgba(83,108,196,0.56)]";
  }
  if (ev.past) {
    return "bg-[var(--ev-past-bg)] text-[var(--ev-past-fg)]";
  }
  if (ev.calendarId === "personal") {
    return "bg-[var(--ev-personal-bg)] text-[var(--ev-personal-fg)]";
  }
  if (ev.calendarId === "work") {
    return "bg-[var(--ev-work-bg)] text-[var(--ev-work-fg)]";
  }
  return "bg-[var(--ev-teams-bg)] text-[var(--ev-teams-fg)]";
}

function eventColumnStyle(ev: CalendarEventItem, rsvpStatus: RsvpStatus) {
  if (ev.conflictColumn === undefined || rsvpStatus === "proposed") {
    return { left: "0px", right: "0px" };
  }
  if (ev.conflictColumn === 0) {
    return { left: "0px", width: "calc(50% - 2px)" };
  }
  return { left: "calc(50% + 2px)", width: "calc(50% - 2px)" };
}

function CalendarEventBlock({
  ev,
  rsvpStatus,
  onClick,
}: {
  readonly ev: CalendarEventItem;
  readonly rsvpStatus: RsvpStatus;
  readonly onClick: () => void;
}) {
  const startHour = ev.id === "ev-arch" && rsvpStatus === "proposed" ? 10 : ev.startHour;
  const topPx = (startHour - 8) * HOUR_HEIGHT;
  const heightPx = (ev.durationMinutes / 60) * HOUR_HEIGHT - 2;
  const isCompact = ev.durationMinutes <= 30;
  const timeText =
    ev.id === "ev-arch" && rsvpStatus === "proposed" ? "10:00 – 10:45" : ev.timeRange;

  return (
    <button
      type="button"
      onClick={onClick}
      style={{
        top: `${String(topPx)}px`,
        height: `${String(heightPx)}px`,
        ...eventColumnStyle(ev, rsvpStatus),
      }}
      className={`absolute overflow-hidden rounded-[7px] px-2.5 py-1.5 text-left transition-all hover:brightness-[0.97] ${eventToneClass(
        ev,
        rsvpStatus,
      )} ${isCompact ? "flex items-center justify-between gap-3" : "flex flex-col justify-start gap-0.5"}`}
    >
      <div
        className={`flex items-center justify-between gap-2 ${isCompact ? "min-w-0" : "w-full"}`}
      >
        <span className="truncate text-[13px] leading-[17px] font-semibold tracking-[-0.01em]">
          {ev.title}
        </span>
        {ev.id === "ev-arch" && rsvpStatus === "pending" && (
          <span className="inline-flex shrink-0 items-center gap-1 text-[10.5px] font-semibold text-accent-deep">
            <span>Pending</span>
            <AlertTriangle size={12.5} strokeWidth={2.2} className="text-danger" />
          </span>
        )}
        {ev.id === "ev-arch" && rsvpStatus === "proposed" && (
          <span className="shrink-0 text-[10.5px] font-semibold text-accent-deep">
            Proposed 10:00
          </span>
        )}
      </div>
      <span
        className={`text-[11.5px] leading-4 tabular-nums opacity-80 ${isCompact ? "shrink-0 whitespace-nowrap" : "truncate"}`}
      >
        {timeText} · {ev.detail}
      </span>
    </button>
  );
}

function CalendarHeaderBar({
  viewMode,
  onChangeMode,
  onOpenSearch,
}: {
  readonly viewMode: "day" | "week";
  readonly onChangeMode: (mode: "day" | "week") => void;
  readonly onOpenSearch: () => void;
}) {
  return (
    <header className="flex h-[54px] shrink-0 items-center justify-between border-b border-hairline px-7">
      <div className="flex items-center gap-3">
        <div className="flex items-baseline gap-2.5">
          <h2 className="text-[17px] font-semibold tracking-[-0.02em] text-ink">
            Tuesday, 15 December
          </h2>
          <span className="text-[12.5px] text-ink-muted">Week 51</span>
        </div>
        <div className="inline-flex items-center gap-1">
          <button
            type="button"
            aria-label="Previous day"
            className="inline-flex h-[26px] w-[26px] cursor-pointer items-center justify-center rounded-[6px] text-ink-secondary hover:bg-surface-hover"
          >
            <ChevronLeft size={14} strokeWidth={2.2} />
          </button>
          <button
            type="button"
            className="h-7 cursor-pointer rounded-[7px] border border-hairline-strong bg-[var(--sheet-canvas)] px-2.5 text-[12px] font-medium text-ink hover:bg-surface-hover"
          >
            Today
          </button>
          <button
            type="button"
            aria-label="Next day"
            className="inline-flex h-[26px] w-[26px] cursor-pointer items-center justify-center rounded-[6px] text-ink-secondary hover:bg-surface-hover"
          >
            <ChevronRight size={14} strokeWidth={2.2} />
          </button>
        </div>
      </div>
      <div className="inline-flex items-center gap-2">
        <div className="inline-flex rounded-[8px] bg-surface-sunk p-0.5 text-[12.5px]">
          {(["day", "week"] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              onClick={() => onChangeMode(mode)}
              className={`cursor-pointer rounded-[6px] px-2.5 py-1 capitalize ${
                viewMode === mode
                  ? "bg-[var(--sheet-canvas)] font-semibold text-ink shadow-[0_1px_2px_rgba(22,24,29,0.08)]"
                  : "text-ink-muted"
              }`}
            >
              {mode}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={onOpenSearch}
          aria-label="Search calendar"
          title="Search (⌘K)"
          className="airdust-press inline-flex h-[30px] w-[30px] cursor-pointer items-center justify-center rounded-[7px] text-ink-secondary hover:bg-surface-hover hover:text-ink"
        >
          <Search size={15} strokeWidth={2} />
        </button>
      </div>
    </header>
  );
}

export function CalendarAgendaView({
  rsvpStatus,
  onOpenEventModal,
  onOpenSearch,
  onOpenInboxItem,
}: CalendarAgendaViewProps) {
  const [visibleCals, setVisibleCals] = useState({ work: true, personal: true, teams: true });
  const [viewMode, setViewMode] = useState<"day" | "week">("day");

  const toggleCal = (key: "work" | "personal" | "teams") => {
    setVisibleCals((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const filteredEvents = CALENDAR_EVENTS.filter((ev) => visibleCals[ev.calendarId]);

  return (
    <>
      <CalendarSidebarPane visibleCals={visibleCals} onToggleCal={toggleCal} />

      <main className="airdust-sheet-canvas flex min-w-0 flex-col overflow-hidden rounded-[14px]">
        <CalendarHeaderBar
          viewMode={viewMode}
          onChangeMode={setViewMode}
          onOpenSearch={onOpenSearch}
        />

        <div className="flex-1 overflow-y-auto px-8 pt-6 pb-8">
          <div className="relative mx-auto h-[760px] max-w-[720px]">
            {HOURS.map((hour) => (
              <div
                key={hour}
                className={`grid grid-cols-[56px_1fr] items-start ${hour === 17 ? "h-px" : "h-[84px]"}`}
              >
                <span className="-translate-y-[7px] pr-3.5 text-right text-[11px] text-ink-muted tabular-nums">
                  {String(hour).padStart(2, "0")}:00
                </span>
                <div className="h-full border-t border-hairline" />
              </div>
            ))}

            <div className="pointer-events-none absolute top-[151.2px] right-2 left-0 z-[5] flex -translate-y-1/2 items-center">
              <span className="mr-[11px] w-[42px] text-right text-[11px] font-semibold text-accent-deep tabular-nums">
                09:48
              </span>
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />
              <span className="h-px flex-1 bg-accent" />
            </div>

            <div className="absolute inset-y-0 right-2 left-[60px]">
              {filteredEvents.map((ev) => (
                <CalendarEventBlock
                  key={ev.id}
                  ev={ev}
                  rsvpStatus={rsvpStatus}
                  onClick={() => {
                    if (ev.id === "ev-arch") {
                      onOpenEventModal();
                    } else if (ev.id === "ev-runway") {
                      onOpenInboxItem("mail-annelie");
                    }
                  }}
                />
              ))}
            </div>
          </div>
        </div>
      </main>
    </>
  );
}
