import { MOCK_TODAY_DAY } from "../lib/mockCalendarData.ts";
import type { CalendarEventItem, CalendarViewMode, RsvpStatus } from "../lib/workspaceTypes.ts";

interface CalendarPeriodGridProps {
  readonly viewMode: Exclude<CalendarViewMode, "day">;
  readonly selectedDay: number;
  readonly events: ReadonlyArray<CalendarEventItem>;
  readonly rsvpById: Readonly<Record<string, RsvpStatus>>;
  readonly onOpenEventModal: (eventId: string) => void;
  readonly onSelectDay: (day: number) => void;
}

const WEEKDAY_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri"] as const;

interface WeekCol {
  readonly key: string;
  readonly day: number;
  readonly inMonth: boolean;
  readonly label: string;
  readonly today: boolean;
}

function getWeekCols(selectedDay: number): ReadonlyArray<WeekCol> {
  const dow = (selectedDay + 1) % 7;
  const monOffset = dow === 0 ? 6 : dow - 1;
  const monday = selectedDay - monOffset;
  return WEEKDAY_SHORT.map((name, idx) => {
    const raw = monday + idx;
    if (raw < 1) {
      return {
        key: `nov-${String(30 + raw)}`,
        day: 30 + raw,
        inMonth: false,
        label: `${name} ${String(30 + raw)}`,
        today: false,
      };
    }
    if (raw > 31) {
      return {
        key: `jan-${String(raw - 31)}`,
        day: raw - 31,
        inMonth: false,
        label: `${name} ${String(raw - 31)}`,
        today: false,
      };
    }
    return {
      key: `dec-${String(raw)}`,
      day: raw,
      inMonth: true,
      label: `${name} ${String(raw)}`,
      today: raw === MOCK_TODAY_DAY,
    };
  });
}

function chipTone(ev: CalendarEventItem, rsvp: RsvpStatus | undefined): string {
  if (ev.inviteId !== undefined) {
    if (rsvp === "declined") {
      return "bg-[var(--ev-past-bg)] text-ink-muted line-through opacity-55";
    }
    if (rsvp === "pending") {
      return "border border-dashed border-[var(--ev-pending-border)] bg-[var(--sheet-canvas)] text-[var(--ev-work-fg)]";
    }
    return "bg-[var(--ev-work-bg)] text-[var(--ev-work-fg)]";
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

function eventShortTime(ev: CalendarEventItem, rsvp: RsvpStatus | undefined): string {
  if (ev.id === "ev-arch" && rsvp === "proposed") {
    return "10:00 (proposed)";
  }
  return ev.timeRange.split("–")[0]?.trim() ?? ev.timeRange;
}

function monthDayCellClass(selected: boolean, isToday: boolean, out: boolean): string {
  if (selected) {
    return "bg-accent font-semibold text-accent-fg";
  }
  if (isToday) {
    return "bg-surface-selected font-semibold text-ink";
  }
  if (out) {
    return "text-ink-muted/45";
  }
  return "text-ink hover:bg-surface-hover";
}

function WeekGrid({
  selectedDay,
  events,
  rsvpById,
  onOpenEventModal,
  onSelectDay,
}: Omit<CalendarPeriodGridProps, "viewMode">) {
  const weekCols = getWeekCols(selectedDay);
  return (
    <div className="grid h-full grid-cols-5 divide-x divide-hairline">
      {weekCols.map((col) => {
        const colEvents = col.inMonth ? events.filter((ev) => ev.dayOfMonth === col.day) : [];
        const isSelected = col.inMonth && col.day === selectedDay;
        return (
          <div key={col.key} className="flex flex-col">
            <button
              type="button"
              disabled={!col.inMonth}
              onClick={() => onSelectDay(col.day)}
              className="flex cursor-pointer items-center justify-between border-b border-hairline px-3.5 py-2.5 text-left hover:bg-surface-hover disabled:cursor-default disabled:opacity-50"
            >
              <span
                className={`text-[12.5px] font-semibold ${isSelected ? "text-ink" : "text-ink-secondary"}`}
              >
                {col.label}
              </span>
              {col.today && (
                <span className="rounded-full bg-accent px-2 py-0.5 text-[10.5px] font-semibold text-accent-fg">
                  Today
                </span>
              )}
            </button>
            <div className="flex flex-1 flex-col gap-2 p-2.5">
              {colEvents.map((ev) => {
                const rsvp = ev.inviteId !== undefined ? rsvpById[ev.inviteId] : undefined;
                return (
                  <button
                    key={ev.id}
                    type="button"
                    onClick={() => onOpenEventModal(ev.id)}
                    className={`airdust-press cursor-pointer rounded-[7px] px-2.5 py-2 text-left text-[12px] ${chipTone(ev, rsvp)}`}
                  >
                    <div className="truncate font-semibold">{ev.title}</div>
                    <div className="mt-0.5 text-[11px] tabular-nums opacity-80">
                      {eventShortTime(ev, rsvp)}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function CalendarPeriodGrid({
  viewMode,
  selectedDay,
  events,
  rsvpById,
  onOpenEventModal,
  onSelectDay,
}: CalendarPeriodGridProps) {
  if (viewMode === "week") {
    return (
      <WeekGrid
        selectedDay={selectedDay}
        events={events}
        rsvpById={rsvpById}
        onOpenEventModal={onOpenEventModal}
        onSelectDay={onSelectDay}
      />
    );
  }

  const cells = [
    { key: "nov-30", day: 30, out: true },
    ...Array.from({ length: 31 }, (_, idx) => ({
      key: `dec-${String(idx + 1)}`,
      day: idx + 1,
      out: false,
    })),
    { key: "jan-1", day: 1, out: true },
    { key: "jan-2", day: 2, out: true },
    { key: "jan-3", day: 3, out: true },
  ];

  return (
    <div className="flex h-full flex-col">
      <div className="grid grid-cols-7 border-b border-hairline text-center text-[11.5px] font-medium text-ink-muted">
        {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((name) => (
          <div key={name} className="py-2">
            {name}
          </div>
        ))}
      </div>
      <div className="grid flex-1 grid-cols-7 grid-rows-5 divide-x divide-y divide-hairline">
        {cells.map((cell) => {
          const isSelected = !cell.out && cell.day === selectedDay;
          const isToday = !cell.out && cell.day === MOCK_TODAY_DAY;
          const dayItems = cell.out ? [] : events.filter((ev) => ev.dayOfMonth === cell.day);
          return (
            <div key={cell.key} className="flex flex-col gap-1 p-2">
              <button
                type="button"
                disabled={cell.out}
                onClick={() => onSelectDay(cell.day)}
                className={`inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-[6px] text-[12px] tabular-nums disabled:cursor-default ${monthDayCellClass(
                  isSelected,
                  isToday,
                  cell.out,
                )}`}
              >
                {cell.day}
              </button>
              {dayItems.map((ev) => {
                const rsvp = ev.inviteId !== undefined ? rsvpById[ev.inviteId] : undefined;
                return (
                  <button
                    key={ev.id}
                    type="button"
                    onClick={() => onOpenEventModal(ev.id)}
                    className={`cursor-pointer truncate rounded-[5px] px-1.5 py-0.5 text-left text-[11px] font-medium ${chipTone(ev, rsvp)}`}
                  >
                    {eventShortTime(ev, rsvp)} {ev.title}
                  </button>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
}
