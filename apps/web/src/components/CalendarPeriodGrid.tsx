import { buildPeriodCols } from "../lib/calendarDates.ts";
import type { CalendarEventItem, CalendarViewMode, RsvpStatus } from "../lib/workspaceTypes.ts";

interface CalendarPeriodGridProps {
  readonly nowMs: number;
  readonly useUtc?: boolean | undefined;
  readonly todayDayOfMonth: number;
  readonly viewMode: Exclude<CalendarViewMode, "day">;
  readonly selectedDay: number;
  readonly events: ReadonlyArray<CalendarEventItem>;
  readonly rsvpById: Readonly<Record<string, RsvpStatus>>;
  readonly onOpenEventModal: (eventId: string) => void;
  readonly onSelectDay: (day: number) => void;
}

function chipTone(ev: CalendarEventItem, rsvp: RsvpStatus | undefined): string {
  if (ev.inviteId !== undefined) {
    if (rsvp === "declined") {
      return "border border-[var(--ev-past-border)] bg-[var(--ev-past-bg)] text-ink-muted line-through opacity-55";
    }
    if (rsvp === "pending") {
      return "border border-dashed border-[var(--ev-pending-border)] bg-[var(--sheet-canvas)] text-[var(--ev-work-fg)]";
    }
    return "border border-[var(--ev-work-border)] bg-[var(--ev-work-bg)] text-[var(--ev-work-fg)]";
  }
  if (ev.past) {
    return "border border-[var(--ev-past-border)] bg-[var(--ev-past-bg)] text-[var(--ev-past-fg)]";
  }
  if (ev.calendarId === "personal") {
    return "border border-[var(--ev-personal-border)] bg-[var(--ev-personal-bg)] text-[var(--ev-personal-fg)]";
  }
  if (ev.calendarId === "work") {
    return "border border-[var(--ev-work-border)] bg-[var(--ev-work-bg)] text-[var(--ev-work-fg)]";
  }
  return "border border-[var(--ev-teams-border)] bg-[var(--ev-teams-bg)] text-[var(--ev-teams-fg)]";
}

/** 3-Day and 7-Day Week calendar grid matching Doop `06` view selector. */
export function CalendarPeriodGrid(props: CalendarPeriodGridProps) {
  const cols = buildPeriodCols({
    nowMs: props.nowMs,
    selectedDay: props.selectedDay,
    todayDayOfMonth: props.todayDayOfMonth,
    count: props.viewMode === "3day" ? 3 : 7,
    useUtc: props.useUtc ?? true,
  });
  const gridColsClass = props.viewMode === "3day" ? "grid-cols-3" : "grid-cols-7";

  return (
    <div className={`grid h-full ${gridColsClass} divide-x divide-hairline`}>
      {cols.map((col) => {
        const colEvents = props.events.filter((ev) => ev.dateKey === col.dateKey);
        const isSelected = col.inMonth && col.day === props.selectedDay;
        return (
          <div key={col.key} className="flex min-w-0 flex-col">
            <button
              type="button"
              disabled={!col.inMonth}
              onClick={() => props.onSelectDay(col.day)}
              className="flex h-[42px] shrink-0 cursor-pointer items-center justify-between border-b border-hairline px-3 text-left hover:bg-surface-hover disabled:cursor-default disabled:opacity-50"
            >
              <span
                className={`truncate text-[12.5px] font-semibold ${isSelected ? "text-ink" : "text-ink-secondary"}`}
              >
                {col.label}
              </span>
              {col.today && (
                <span className="shrink-0 rounded-full bg-accent px-1.5 py-0.5 text-[10px] font-semibold text-accent-fg">
                  Today
                </span>
              )}
            </button>
            <div className="flex flex-1 flex-col gap-1.5 overflow-y-auto p-2">
              {colEvents.map((ev) => {
                const rsvp = ev.inviteId !== undefined ? props.rsvpById[ev.inviteId] : undefined;
                return (
                  <button
                    key={`${ev.id}-${String(col.day)}`}
                    type="button"
                    onClick={() => props.onOpenEventModal(ev.id)}
                    className={`airdust-press cursor-pointer rounded-[7px] px-2 py-1.5 text-left text-[12px] ${chipTone(ev, rsvp)}`}
                  >
                    <div className="truncate font-semibold">{ev.title}</div>
                    <div className="mt-0.5 text-[11px] tabular-nums opacity-80">
                      {ev.timeRange.split("–")[0]?.trim() ?? ev.timeRange}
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
