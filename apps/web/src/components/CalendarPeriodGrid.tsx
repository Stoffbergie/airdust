import { isAttended } from "@airdust/shared/calendarLayout";

import {
  calendarEventCardStyle,
  isTentative,
  resolveEventCalendarColor,
} from "../lib/calendarColors.ts";
import {
  buildPeriodCols,
  type CalendarWeekCol,
  formatLocalGmtOffset,
  getNowMarker,
} from "../lib/calendarDates.ts";
import {
  GRID_HOURS,
  HOURS_PER_DAY,
  partitionPeriodEvents,
  recomputeVisibleOverlapColumns,
} from "../lib/calendarGridLayout.ts";
import { type BlockGrip, useOpenEventDrag } from "../lib/event/useOpenEventDrag.ts";
import { findMeetingCues, type GridNow } from "../lib/meetingCues.ts";
import { useCalendarScroll } from "../lib/useCalendarScroll.ts";
import { useClock } from "../lib/useClock.ts";
import type { AccountSummary, CalendarEventItem, CalendarViewMode } from "../lib/workspaceTypes.ts";
import { CALENDAR_WEEK_HOUR_HEIGHT, CalendarEventBlock } from "./CalendarEventBlock.tsx";

interface CalendarPeriodGridProps {
  readonly nowMs: number;
  readonly useUtc: boolean;
  readonly todayDateKey: string;
  readonly viewMode: Exclude<CalendarViewMode, "day">;
  readonly selectedDateKey: string;
  readonly events: ReadonlyArray<CalendarEventItem>;
  readonly datesWithEvents: ReadonlySet<string>;
  readonly accountsById: ReadonlyMap<string, AccountSummary>;
  readonly hiddenAccountIds: ReadonlySet<string>;
  readonly onOpenEventModal: (eventId: string) => void;
  readonly onSelectDate: (dateKey: string) => void;
}

function PeriodHeaderRow(props: {
  readonly zoneLabel: string;
  readonly cols: ReadonlyArray<CalendarWeekCol>;
  readonly selectedDateKey: string;
  readonly gridColsClass: string;
  readonly onSelectDate: (dateKey: string) => void;
}) {
  return (
    <div className="grid shrink-0 grid-cols-[58px_1fr] border-b border-hairline">
      <div className="flex h-[42px] items-center justify-end pr-2.5 text-[10.5px] text-ink-muted tabular-nums">
        {props.zoneLabel}
      </div>
      <div
        className={`grid ${props.gridColsClass} divide-x divide-hairline border-l border-hairline`}
      >
        {props.cols.map((col) => {
          const isSelected = col.dateKey === props.selectedDateKey;
          return (
            <button
              key={col.dateKey}
              type="button"
              onClick={() => props.onSelectDate(col.dateKey)}
              className="flex h-[42px] min-w-0 cursor-pointer items-center justify-between gap-1 px-2.5 text-left hover:bg-surface-hover"
            >
              <span
                className={`truncate text-[12px] font-semibold ${
                  col.today || isSelected ? "text-ink" : "text-ink-secondary"
                }`}
              >
                {col.label}
              </span>
              {col.today && (
                <span
                  className="h-2 w-2 shrink-0 rounded-full bg-[var(--now-pill)]"
                  aria-label="Today"
                />
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function PeriodAllDayStrip(props: {
  readonly cols: ReadonlyArray<CalendarWeekCol>;
  readonly allDayByDate: ReadonlyMap<string, ReadonlyArray<CalendarEventItem>>;
  readonly accountsById: ReadonlyMap<string, AccountSummary>;
  readonly hiddenAccountIds: ReadonlySet<string>;
  readonly gridColsClass: string;
  readonly onOpenEventModal: (eventId: string) => void;
}) {
  return (
    <div className="grid max-h-[120px] shrink-0 grid-cols-[58px_1fr] overflow-y-auto border-b border-hairline bg-surface-subtle/50">
      <div className="flex items-start justify-end py-1.5 pr-2.5 text-[10.5px] text-ink-muted">
        All day
      </div>
      <div
        className={`grid ${props.gridColsClass} divide-x divide-hairline border-l border-hairline`}
      >
        {props.cols.map((col) => {
          const items = props.allDayByDate.get(col.dateKey) ?? [];
          return (
            <div key={col.dateKey} className="flex min-w-0 flex-col gap-1 p-1.5">
              {items.map((ev) => {
                const color = resolveEventCalendarColor(
                  ev,
                  props.accountsById,
                  props.hiddenAccountIds,
                );
                const attended = isAttended(ev);
                const pending = isTentative(ev);
                return (
                  <button
                    key={ev.id}
                    type="button"
                    onClick={() => props.onOpenEventModal(ev.id)}
                    style={calendarEventCardStyle(color, { past: ev.past, pending, attended })}
                    className={`airdust-press truncate rounded-[5px] px-[7px] py-[3px] text-left text-[11px] font-medium ${attended ? "" : "line-through opacity-55"}`}
                  >
                    {ev.title}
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

function PeriodTimeGutter(props: {
  readonly showNowPill: boolean;
  readonly nowTopPx: number;
  readonly nowLabel: string;
}) {
  return (
    <div className="relative select-none">
      {GRID_HOURS.map((hour) => (
        <div
          key={hour}
          style={{
            height: hour === HOURS_PER_DAY ? "1px" : `${String(CALENDAR_WEEK_HOUR_HEIGHT)}px`,
          }}
          className="pr-2.5 text-right"
        >
          <span className="inline-block -translate-y-[7px] text-[10.5px] text-ink-muted tabular-nums">
            {String(hour).padStart(2, "0")}:00
          </span>
        </div>
      ))}
      {props.showNowPill && (
        <div
          style={{ top: `${String(props.nowTopPx)}px` }}
          className="pointer-events-none absolute right-1.5 z-[6] -translate-y-1/2"
        >
          <span className="inline-flex h-[17px] w-[42px] items-center justify-center rounded-full bg-[var(--now-pill)] text-[9.5px] font-bold text-[var(--now-line-text)] tabular-nums">
            {props.nowLabel}
          </span>
        </div>
      )}
    </div>
  );
}

function PeriodDayColumn(props: {
  readonly col: CalendarWeekCol;
  readonly now: GridNow;
  readonly events: ReadonlyArray<CalendarEventItem>;
  readonly grip: BlockGrip | undefined;
  readonly accountsById: ReadonlyMap<string, AccountSummary>;
  readonly hiddenAccountIds: ReadonlySet<string>;
  readonly onOpenEventModal: (eventId: string) => void;
}) {
  const timed = recomputeVisibleOverlapColumns(props.events);
  const cues = props.col.today
    ? findMeetingCues(timed, props.now, { hourHeight: CALENDAR_WEEK_HOUR_HEIGHT, compact: true })
    : undefined;
  const ownAddresses = [...props.accountsById.values()].map(({ address }) => address);
  return (
    <div className="relative min-w-0">
      {GRID_HOURS.map((hour) => (
        <div
          key={hour}
          style={{
            height: hour === HOURS_PER_DAY ? "1px" : `${String(CALENDAR_WEEK_HOUR_HEIGHT)}px`,
          }}
          className="relative border-t border-[var(--cal-grid)]"
        >
          {hour < HOURS_PER_DAY && (
            <div className="pointer-events-none absolute inset-x-0 top-1/2 border-t border-dashed border-[var(--cal-grid)] opacity-55" />
          )}
        </div>
      ))}
      {props.col.today && (
        <div
          style={{ top: `${String(props.now.topPx)}px` }}
          className="pointer-events-none absolute inset-x-0 z-[5] h-[2px] -translate-y-1/2 bg-[var(--now-line)]"
        />
      )}
      <div className="absolute inset-0">
        {timed.map((ev) => (
          <CalendarEventBlock
            key={ev.id}
            ev={ev}
            calendarColor={resolveEventCalendarColor(
              ev,
              props.accountsById,
              props.hiddenAccountIds,
            )}
            ownAddresses={ownAddresses}
            hourHeight={CALENDAR_WEEK_HOUR_HEIGHT}
            compact
            cue={cues?.get(ev.id)}
            grip={props.grip?.eventId === ev.id ? props.grip : undefined}
            onClick={() => props.onOpenEventModal(ev.id)}
          />
        ))}
      </div>
    </div>
  );
}

/** Work Week (Mon–Fri) and Week (Mon–Sun) timeline grid with left time axis and positioned blocks. */
export function CalendarPeriodGrid(props: CalendarPeriodGridProps) {
  const clock = useClock(props.useUtc ? props.nowMs : undefined);
  const nowMs = Math.max(clock.nowMs, props.nowMs);
  const now = getNowMarker(nowMs, props.useUtc);
  const cols = buildPeriodCols({
    selectedDateKey: props.selectedDateKey,
    todayDateKey: props.todayDateKey,
    count: props.viewMode === "work-week" ? 5 : 7,
  });
  const firstDateKey = cols[0]?.dateKey ?? props.selectedDateKey;
  const gridColsClass = props.viewMode === "work-week" ? "grid-cols-5" : "grid-cols-7";
  const { allDayByDate, timedByDate, hasAllDay, openingHour } = partitionPeriodEvents(
    props.events,
    new Set(cols.map((col) => col.dateKey)),
    props.useUtc,
  );
  const showNowLine = cols.some((col) => col.today);
  const nowTopPx = now.hour * CALENDAR_WEEK_HOUR_HEIGHT;
  const scrollRef = useCalendarScroll({
    periodKey: firstDateKey,
    firstEventPx: openingHour * CALENDAR_WEEK_HOUR_HEIGHT,
    nowPx: showNowLine ? nowTopPx : undefined,
    hasEvents: cols.some((col) => props.datesWithEvents.has(col.dateKey)),
  });
  const { columnsRef, grip } = useOpenEventDrag({
    dateKeys: cols.map((col) => col.dateKey),
    hourHeight: CALENDAR_WEEK_HOUR_HEIGHT,
    useUtc: props.useUtc,
  });
  const totalHeight = HOURS_PER_DAY * CALENDAR_WEEK_HOUR_HEIGHT + 4;

  return (
    <div data-calendar-space className="flex flex-1 flex-col overflow-hidden">
      <PeriodHeaderRow
        cols={cols}
        zoneLabel={formatLocalGmtOffset(firstDateKey, props.useUtc)}
        selectedDateKey={props.selectedDateKey}
        gridColsClass={gridColsClass}
        onSelectDate={props.onSelectDate}
      />
      {hasAllDay && (
        <PeriodAllDayStrip
          cols={cols}
          allDayByDate={allDayByDate}
          accountsById={props.accountsById}
          hiddenAccountIds={props.hiddenAccountIds}
          gridColsClass={gridColsClass}
          onOpenEventModal={props.onOpenEventModal}
        />
      )}
      <div ref={scrollRef} className="flex-1 overflow-y-auto pt-3 pb-8">
        <div
          className="relative grid grid-cols-[58px_1fr]"
          style={{ height: `${String(totalHeight)}px` }}
        >
          <PeriodTimeGutter showNowPill={showNowLine} nowTopPx={nowTopPx} nowLabel={now.label} />
          <div
            ref={columnsRef}
            className={`relative grid ${gridColsClass} divide-x divide-hairline border-l border-hairline`}
          >
            {cols.map((col) => (
              <PeriodDayColumn
                key={col.dateKey}
                col={col}
                now={{ ms: nowMs, topPx: nowTopPx }}
                events={timedByDate.get(col.dateKey) ?? []}
                grip={grip}
                accountsById={props.accountsById}
                hiddenAccountIds={props.hiddenAccountIds}
                onOpenEventModal={props.onOpenEventModal}
              />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
