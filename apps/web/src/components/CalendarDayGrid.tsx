import { formatLocalGmtOffset, getCalendarMonthMeta } from "../lib/calendarDates.ts";
import type { CalendarEventItem, RsvpStatus } from "../lib/workspaceTypes.ts";
import { CALENDAR_HOUR_HEIGHT, CalendarEventBlock } from "./CalendarEventBlock.tsx";

interface CalendarDayGridProps {
  readonly nowMs: number;
  readonly useUtc?: boolean | undefined;
  readonly todayDayOfMonth: number;
  readonly selectedDay: number;
  readonly dayEvents: ReadonlyArray<CalendarEventItem>;
  readonly rsvpById: Readonly<Record<string, RsvpStatus>>;
  readonly onProposeEvent: (inviteId: string) => void;
  readonly onOpenEventModal: (eventId: string) => void;
}

/**
 * Day timeline grid matching Doop `06` geometry (84px/hr, GMT/all-day strip, dashed half-hour
 * rules, 1px tinted event borders, and filled red now-pill).
 */
export function CalendarDayGrid({
  nowMs,
  useUtc = true,
  todayDayOfMonth,
  selectedDay,
  dayEvents,
  rsvpById,
  onProposeEvent,
  onOpenEventModal,
}: CalendarDayGridProps) {
  const meta = getCalendarMonthMeta(nowMs, useUtc);
  const allDayEvents = dayEvents.filter((ev) => ev.isAllDay);
  const timedEvents = dayEvents.filter((ev) => !ev.isAllDay);
  const minEvHour = timedEvents.reduce((min, ev) => Math.min(min, Math.floor(ev.startHour)), 8);
  const maxEvHour = timedEvents.reduce(
    (max, ev) => Math.max(max, Math.ceil(ev.startHour + ev.durationMinutes / 60)),
    17,
  );
  const startHour = Math.max(0, Math.min(8, minEvHour));
  const endHour = Math.min(23, Math.max(17, maxEvHour));
  const hours = Array.from({ length: endHour - startHour + 1 }, (_, i) => startHour + i);
  const totalHeight = (endHour - startHour) * CALENDAR_HOUR_HEIGHT + 4;
  const nowTopPx = (meta.nowHour - startHour) * CALENDAR_HOUR_HEIGHT;
  const showNowLine =
    selectedDay === todayDayOfMonth && meta.nowHour >= startHour && meta.nowHour <= endHour;

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <div className="grid shrink-0 grid-cols-[62px_1fr] items-center border-b border-hairline px-6 py-2 text-[11px] text-ink-muted">
        <span className="pr-3 text-right tabular-nums">{formatLocalGmtOffset()}</span>
        {allDayEvents.length === 0 ? (
          <span className="pl-2">No all-day events</span>
        ) : (
          <div className="flex flex-wrap items-center gap-1.5 pl-2">
            {allDayEvents.map((ev) => (
              <button
                key={ev.id}
                type="button"
                onClick={() => onOpenEventModal(ev.id)}
                className="airdust-press cursor-pointer rounded-[6px] border border-[var(--ev-work-border)] bg-[var(--ev-work-bg)] px-2 py-0.5 text-[11.5px] font-medium text-[var(--ev-work-fg)]"
              >
                {ev.title}
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="flex-1 overflow-y-auto px-6 pt-3 pb-8">
        <div
          className="relative mx-auto max-w-[740px]"
          style={{ height: `${String(totalHeight)}px` }}
        >
          {hours.map((hour) => (
            <div
              key={hour}
              className="grid grid-cols-[62px_1fr] items-start"
              style={{ height: hour === endHour ? "1px" : `${String(CALENDAR_HOUR_HEIGHT)}px` }}
            >
              <span className="-translate-y-[7px] pr-3 text-right text-[11px] text-ink-muted tabular-nums">
                {String(hour).padStart(2, "0")}:00
              </span>
              <div className="relative h-full border-t border-[var(--cal-grid)]">
                {hour < endHour && (
                  <div className="pointer-events-none absolute inset-x-0 top-1/2 border-t border-dashed border-[var(--cal-grid)] opacity-60" />
                )}
              </div>
            </div>
          ))}

          {showNowLine && (
            <div
              style={{ top: `${String(nowTopPx)}px` }}
              className="pointer-events-none absolute right-0 left-0 z-[5] flex -translate-y-1/2 items-center"
            >
              <span className="mr-2 ml-auto inline-flex h-[18px] w-[46px] shrink-0 items-center justify-center rounded-full bg-[var(--now-pill)] text-[10px] font-bold text-[var(--now-line-text)] tabular-nums">
                {meta.nowLabel}
              </span>
              <span className="h-[2px] flex-1 bg-[var(--now-line)]" />
            </div>
          )}

          <div className="absolute inset-y-0 right-0 left-[66px]">
            {timedEvents.map((ev) => (
              <CalendarEventBlock
                key={`${ev.id}-${String(ev.dayOfMonth)}-${String(ev.startHour)}`}
                ev={ev}
                startHourBase={startHour}
                monthShort={meta.monthShort}
                rsvp={ev.inviteId !== undefined ? rsvpById[ev.inviteId] : undefined}
                onPropose={() => {
                  if (ev.inviteId !== undefined) {
                    onProposeEvent(ev.inviteId);
                  }
                }}
                onClick={() => onOpenEventModal(ev.id)}
              />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
