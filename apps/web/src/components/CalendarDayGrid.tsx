import { resolveEventCalendarColor } from "../lib/calendarColors.ts";
import { getNowMarker } from "../lib/calendarDates.ts";
import { findOpeningHour, GRID_HOURS, HOURS_PER_DAY } from "../lib/calendarGridLayout.ts";
import { useOpenEventDrag } from "../lib/event/useOpenEventDrag.ts";
import { findMeetingCues } from "../lib/meetingCues.ts";
import { useCalendarScroll } from "../lib/useCalendarScroll.ts";
import { useClock } from "../lib/useClock.ts";
import type { AccountSummary, CalendarEventItem } from "../lib/workspaceTypes.ts";
import { CALENDAR_HOUR_HEIGHT, CalendarEventBlock } from "./CalendarEventBlock.tsx";

interface CalendarDayGridProps {
  readonly nowMs: number;
  readonly useUtc: boolean;
  readonly todayDateKey: string;
  readonly selectedDateKey: string;
  readonly dayEvents: ReadonlyArray<CalendarEventItem>;
  readonly datesWithEvents: ReadonlySet<string>;
  readonly accountsById: ReadonlyMap<string, AccountSummary>;
  readonly hiddenAccountIds: ReadonlySet<string>;
  readonly onOpenEventModal: (eventId: string) => void;
}

/**
 * Day timeline grid (84px/hr, dashed half-hour rules, per-calendar tinted event blocks, and filled
 * red now-pill).
 */
export function CalendarDayGrid({
  nowMs,
  useUtc,
  todayDateKey,
  selectedDateKey,
  dayEvents,
  datesWithEvents,
  accountsById,
  hiddenAccountIds,
  onOpenEventModal,
}: CalendarDayGridProps) {
  const clock = useClock(useUtc ? nowMs : undefined);
  const shownNowMs = Math.max(clock.nowMs, nowMs);
  const now = getNowMarker(shownNowMs, useUtc);
  const nowTopPx = now.hour * CALENDAR_HOUR_HEIGHT;
  const showNowLine = selectedDateKey === todayDateKey;
  const cues = showNowLine
    ? findMeetingCues(
        dayEvents,
        { ms: shownNowMs, topPx: nowTopPx },
        { hourHeight: CALENDAR_HOUR_HEIGHT, compact: false },
      )
    : undefined;
  const scrollRef = useCalendarScroll({
    periodKey: selectedDateKey,
    firstEventPx: findOpeningHour(dayEvents, useUtc) * CALENDAR_HOUR_HEIGHT,
    nowPx: showNowLine ? nowTopPx : undefined,
    hasEvents: datesWithEvents.has(selectedDateKey),
  });
  const { columnsRef, grip } = useOpenEventDrag({
    dateKeys: [selectedDateKey],
    hourHeight: CALENDAR_HOUR_HEIGHT,
    useUtc,
  });
  const totalHeight = HOURS_PER_DAY * CALENDAR_HOUR_HEIGHT + 4;
  const ownAddresses = [...accountsById.values()].map(({ address }) => address);

  return (
    <div data-calendar-space className="flex flex-1 flex-col overflow-hidden">
      <div ref={scrollRef} className="flex-1 overflow-y-auto px-6 pt-3 pb-8">
        <div
          className="relative mx-auto max-w-[740px]"
          style={{ height: `${String(totalHeight)}px` }}
        >
          {GRID_HOURS.map((hour) => (
            <div
              key={hour}
              className="grid grid-cols-[62px_1fr] items-start"
              style={{
                height: hour === HOURS_PER_DAY ? "1px" : `${String(CALENDAR_HOUR_HEIGHT)}px`,
              }}
            >
              <span className="-translate-y-[7px] pr-3 text-right text-[11px] text-ink-muted tabular-nums">
                {String(hour).padStart(2, "0")}:00
              </span>
              <div className="relative h-full border-t border-[var(--cal-grid)]">
                {hour < HOURS_PER_DAY && (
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
                {now.label}
              </span>
              <span className="h-[2px] flex-1 bg-[var(--now-line)]" />
            </div>
          )}

          <div ref={columnsRef} className="absolute inset-y-0 right-0 left-[66px]">
            {dayEvents.map((ev) => (
              <CalendarEventBlock
                key={ev.id}
                ev={ev}
                calendarColor={resolveEventCalendarColor(ev, accountsById, hiddenAccountIds)}
                ownAddresses={ownAddresses}
                cue={cues?.get(ev.id)}
                grip={grip?.eventId === ev.id ? grip : undefined}
                onClick={() => onOpenEventModal(ev.id)}
              />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
