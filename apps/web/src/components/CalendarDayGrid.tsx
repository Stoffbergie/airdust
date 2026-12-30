import { isAllDayLike, isAttended } from "@airdust/shared/calendarLayout";

import {
  calendarEventCardStyle,
  isTentative,
  resolveEventCalendarColor,
} from "../lib/calendarColors.ts";
import { formatLocalGmtOffset, getNowMarker } from "../lib/calendarDates.ts";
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

function DayAllDayStrip(props: {
  readonly zoneLabel: string;
  readonly allDayEvents: ReadonlyArray<CalendarEventItem>;
  readonly accountsById: ReadonlyMap<string, AccountSummary>;
  readonly hiddenAccountIds: ReadonlySet<string>;
  readonly onOpenEventModal: (eventId: string) => void;
}) {
  return (
    <div className="grid max-h-[96px] shrink-0 grid-cols-[62px_1fr] items-center overflow-y-auto border-b border-hairline px-6 py-2 text-[11px] text-ink-muted">
      <span className="pr-3 text-right tabular-nums">{props.zoneLabel}</span>
      {props.allDayEvents.length === 0 ? (
        <span className="pl-2">No all-day events</span>
      ) : (
        <div className="flex flex-wrap items-center gap-1.5 pl-2">
          {props.allDayEvents.map((ev) => {
            const colorHex = resolveEventCalendarColor(
              ev,
              props.accountsById,
              props.hiddenAccountIds,
            );
            const attended = isAttended(ev);
            const isPending = isTentative(ev);
            return (
              <button
                key={ev.id}
                type="button"
                onClick={() => props.onOpenEventModal(ev.id)}
                style={calendarEventCardStyle(colorHex, {
                  past: ev.past,
                  pending: isPending,
                  attended,
                })}
                className={`airdust-press cursor-pointer rounded-[6px] px-[9px] py-[3px] text-[11.5px] font-medium ${attended ? "" : "line-through opacity-55"}`}
              >
                {ev.title}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/**
 * Day timeline grid (84px/hr, GMT/all-day strip, dashed half-hour rules, per-calendar tinted event
 * blocks, and filled red now-pill).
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
  const allDayEvents = dayEvents.filter(isAllDayLike);
  const timedEvents = dayEvents.filter((ev) => !isAllDayLike(ev));
  const nowTopPx = now.hour * CALENDAR_HOUR_HEIGHT;
  const showNowLine = selectedDateKey === todayDateKey;
  const cues = showNowLine
    ? findMeetingCues(
        timedEvents,
        { ms: shownNowMs, topPx: nowTopPx },
        { hourHeight: CALENDAR_HOUR_HEIGHT, compact: false },
      )
    : undefined;
  const scrollRef = useCalendarScroll({
    periodKey: selectedDateKey,
    firstEventPx: findOpeningHour(timedEvents, useUtc) * CALENDAR_HOUR_HEIGHT,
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
      <DayAllDayStrip
        zoneLabel={formatLocalGmtOffset(selectedDateKey, useUtc)}
        allDayEvents={allDayEvents}
        accountsById={accountsById}
        hiddenAccountIds={hiddenAccountIds}
        onOpenEventModal={onOpenEventModal}
      />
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
            {timedEvents.map((ev) => (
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
