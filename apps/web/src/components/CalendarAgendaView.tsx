import { ChevronLeft, ChevronRight, Search } from "lucide-react";
import { useState } from "react";

import { CALENDAR_EVENTS, MOCK_TODAY_DAY } from "../lib/mockCalendarData.ts";
import type { CalendarViewMode, RsvpStatus } from "../lib/workspaceTypes.ts";
import { CalendarDayGrid } from "./CalendarDayGrid.tsx";
import { CalendarPeriodGrid } from "./CalendarPeriodGrid.tsx";
import { CalendarSidebarPane } from "./CalendarSidebarPane.tsx";
import { ActionButton } from "./ui/action-button.tsx";
import { IconTooltip } from "./ui/icon-tooltip.tsx";
import { SegmentedTabs } from "./ui/segmented-tabs.tsx";

interface CalendarAgendaViewProps {
  readonly selectedDay: number;
  readonly onSelectDay: (day: number) => void;
  readonly rsvpById: Readonly<Record<string, RsvpStatus>>;
  readonly onChangeRsvp: (inviteId: string, status: RsvpStatus) => void;
  readonly onOpenEventModal: (eventId: string) => void;
  readonly onOpenSearch: () => void;
}

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const VIEW_OPTIONS: ReadonlyArray<{ readonly value: CalendarViewMode; readonly label: string }> = [
  { value: "day", label: "Day" },
  { value: "week", label: "Week" },
  { value: "month", label: "Month" },
];

function formatDayHeading(day: number): string {
  const dow = DAY_NAMES[(day + 1) % 7] ?? "Tuesday";
  return `${dow}, ${String(day)} December`;
}

function CalendarHeaderBar({
  selectedDay,
  viewMode,
  onStepDay,
  onJumpToday,
  onChangeMode,
  onOpenSearch,
}: {
  readonly selectedDay: number;
  readonly viewMode: CalendarViewMode;
  readonly onStepDay: (delta: number) => void;
  readonly onJumpToday: () => void;
  readonly onChangeMode: (mode: CalendarViewMode) => void;
  readonly onOpenSearch: () => void;
}) {
  return (
    <header className="flex h-[54px] shrink-0 items-center justify-between border-b border-hairline px-6">
      <div className="flex items-center gap-3">
        <div className="flex items-baseline gap-2.5">
          <h2 className="text-[17px] font-semibold tracking-[-0.02em] text-ink">
            {viewMode === "month" ? "December 2026" : formatDayHeading(selectedDay)}
          </h2>
          <span className="text-[12.5px] text-ink-muted">
            Week {String(49 + Math.floor(selectedDay / 7))}
          </span>
        </div>
        <div className="inline-flex items-center gap-1">
          <button
            type="button"
            onClick={() => onStepDay(-1)}
            aria-label="Previous day"
            className="inline-flex h-[26px] w-[26px] cursor-pointer items-center justify-center rounded-[6px] text-ink-secondary hover:bg-surface-hover"
          >
            <ChevronLeft size={14} strokeWidth={2.1} />
          </button>
          <ActionButton tone="secondary" size="sm" onClick={onJumpToday}>
            Today
          </ActionButton>
          <button
            type="button"
            onClick={() => onStepDay(1)}
            aria-label="Next day"
            className="inline-flex h-[26px] w-[26px] cursor-pointer items-center justify-center rounded-[6px] text-ink-secondary hover:bg-surface-hover"
          >
            <ChevronRight size={14} strokeWidth={2.1} />
          </button>
        </div>
      </div>
      <div className="inline-flex items-center gap-2">
        <SegmentedTabs
          value={viewMode}
          onChange={onChangeMode}
          options={VIEW_OPTIONS}
          ariaLabel="Calendar view mode"
        />
        <IconTooltip label="Search calendar" shortcut="⌘K">
          <button
            type="button"
            onClick={onOpenSearch}
            aria-label="Search calendar"
            className="airdust-press inline-flex h-[30px] w-[30px] cursor-pointer items-center justify-center rounded-[7px] text-ink-secondary hover:bg-surface-hover hover:text-ink"
          >
            <Search size={15.5} strokeWidth={1.85} />
          </button>
        </IconTooltip>
      </div>
    </header>
  );
}

export function CalendarAgendaView({
  selectedDay,
  onSelectDay,
  rsvpById,
  onChangeRsvp,
  onOpenEventModal,
  onOpenSearch,
}: CalendarAgendaViewProps) {
  const [visibleCals, setVisibleCals] = useState({ work: true, personal: true, teams: true });
  const [viewMode, setViewMode] = useState<CalendarViewMode>("day");

  const toggleCal = (key: "work" | "personal" | "teams") => {
    setVisibleCals((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const filteredEvents = CALENDAR_EVENTS.filter((ev) => visibleCals[ev.calendarId]);
  const dayEvents = filteredEvents.filter((ev) => ev.dayOfMonth === selectedDay);
  const archRsvp = rsvpById["invite-arch"] ?? "pending";

  return (
    <>
      <CalendarSidebarPane
        selectedDay={selectedDay}
        onSelectDay={(day) => {
          onSelectDay(day);
          setViewMode("day");
        }}
        visibleCals={visibleCals}
        onToggleCal={toggleCal}
      />

      <main className="airdust-sheet-canvas flex min-w-0 flex-col overflow-hidden">
        <CalendarHeaderBar
          selectedDay={selectedDay}
          viewMode={viewMode}
          onStepDay={(delta) => onSelectDay(Math.min(31, Math.max(1, selectedDay + delta)))}
          onJumpToday={() => {
            onSelectDay(MOCK_TODAY_DAY);
            setViewMode("day");
          }}
          onChangeMode={setViewMode}
          onOpenSearch={onOpenSearch}
        />

        {viewMode !== "day" ? (
          <div className="flex-1 overflow-y-auto">
            <CalendarPeriodGrid
              viewMode={viewMode}
              selectedDay={selectedDay}
              events={filteredEvents}
              rsvpById={rsvpById}
              onOpenEventModal={onOpenEventModal}
              onSelectDay={(day) => {
                onSelectDay(day);
                setViewMode("day");
              }}
            />
          </div>
        ) : (
          <CalendarDayGrid
            selectedDay={selectedDay}
            dayEvents={dayEvents}
            rsvpById={rsvpById}
            archRsvp={archRsvp}
            onProposeArch={() => onChangeRsvp("invite-arch", "proposed")}
            onOpenEventModal={onOpenEventModal}
          />
        )}
      </main>
    </>
  );
}
