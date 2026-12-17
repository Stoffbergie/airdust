import {
  allDayChipClass,
  calendarEventCardStyle,
  resolveEventCalendarColor,
} from "../lib/calendarColors.ts";
import {
  buildPeriodCols,
  type CalendarWeekCol,
  formatLocalGmtOffset,
  getCalendarMonthMeta,
} from "../lib/calendarDates.ts";
import {
  partitionPeriodEvents,
  recomputeVisibleOverlapColumns,
} from "../lib/calendarGridLayout.ts";
import type {
  AccountSummary,
  CalendarEventItem,
  CalendarViewMode,
  RsvpStatus,
} from "../lib/workspaceTypes.ts";
import { CALENDAR_WEEK_HOUR_HEIGHT, CalendarEventBlock } from "./CalendarEventBlock.tsx";

interface CalendarPeriodGridProps {
  readonly nowMs: number;
  readonly useUtc?: boolean | undefined;
  readonly todayDayOfMonth: number;
  readonly viewMode: Exclude<CalendarViewMode, "day">;
  readonly selectedDay: number;
  readonly events: ReadonlyArray<CalendarEventItem>;
  readonly accountsById: ReadonlyMap<string, AccountSummary>;
  readonly hiddenAccountIds: ReadonlySet<string>;
  readonly rsvpById: Readonly<Record<string, RsvpStatus>>;
  readonly onOpenEventModal: (eventId: string) => void;
  readonly onSelectDay: (day: number) => void;
}

function PeriodHeaderRow(props: {
  readonly cols: ReadonlyArray<CalendarWeekCol>;
  readonly selectedDay: number;
  readonly gridColsClass: string;
  readonly onSelectDay: (day: number) => void;
}) {
  return (
    <div className="grid shrink-0 grid-cols-[58px_1fr] border-b border-hairline">
      <div className="flex h-[42px] items-center justify-end pr-2.5 text-[10.5px] text-ink-muted tabular-nums">
        {formatLocalGmtOffset()}
      </div>
      <div
        className={`grid ${props.gridColsClass} divide-x divide-hairline border-l border-hairline`}
      >
        {props.cols.map((col) => {
          const isSelected = col.inMonth && col.day === props.selectedDay;
          return (
            <button
              key={col.key}
              type="button"
              disabled={!col.inMonth}
              onClick={() => props.onSelectDay(col.day)}
              className="flex h-[42px] min-w-0 cursor-pointer items-center justify-between gap-1 px-2.5 text-left hover:bg-surface-hover disabled:cursor-default disabled:opacity-45"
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
  readonly rsvpById: Readonly<Record<string, RsvpStatus>>;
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
            <div key={col.key} className="flex min-w-0 flex-col gap-1 p-1.5">
              {items.map((ev) => {
                const color = resolveEventCalendarColor(
                  ev,
                  props.accountsById,
                  props.hiddenAccountIds,
                );
                const rsvp = ev.inviteId !== undefined ? props.rsvpById[ev.inviteId] : undefined;
                const declined = ev.inviteId !== undefined && rsvp === "declined";
                const pending =
                  ev.inviteId !== undefined && (rsvp === undefined || rsvp === "pending");
                return (
                  <button
                    key={ev.id}
                    type="button"
                    onClick={() => props.onOpenEventModal(ev.id)}
                    style={calendarEventCardStyle(color, { past: ev.past, pending, declined })}
                    className={`airdust-press truncate rounded-[5px] px-1.5 py-0.5 text-left text-[11px] font-medium ${allDayChipClass(declined, pending)}`}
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
  readonly hours: ReadonlyArray<number>;
  readonly endHour: number;
  readonly showNowPill: boolean;
  readonly nowTopPx: number;
  readonly nowLabel: string;
}) {
  return (
    <div className="relative select-none">
      {props.hours.map((hour) => (
        <div
          key={hour}
          style={{
            height: hour === props.endHour ? "1px" : `${String(CALENDAR_WEEK_HOUR_HEIGHT)}px`,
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
  readonly hours: ReadonlyArray<number>;
  readonly startHour: number;
  readonly endHour: number;
  readonly showNowLine: boolean;
  readonly nowTopPx: number;
  readonly events: ReadonlyArray<CalendarEventItem>;
  readonly accountsById: ReadonlyMap<string, AccountSummary>;
  readonly hiddenAccountIds: ReadonlySet<string>;
  readonly rsvpById: Readonly<Record<string, RsvpStatus>>;
  readonly onOpenEventModal: (eventId: string) => void;
}) {
  const timed = recomputeVisibleOverlapColumns(props.events);
  return (
    <div className="relative min-w-0">
      {props.hours.map((hour) => (
        <div
          key={hour}
          style={{
            height: hour === props.endHour ? "1px" : `${String(CALENDAR_WEEK_HOUR_HEIGHT)}px`,
          }}
          className="relative border-t border-[var(--cal-grid)]"
        >
          {hour < props.endHour && (
            <div className="pointer-events-none absolute inset-x-0 top-1/2 border-t border-dashed border-[var(--cal-grid)] opacity-55" />
          )}
        </div>
      ))}
      {props.col.today && props.showNowLine && (
        <div
          style={{ top: `${String(props.nowTopPx)}px` }}
          className="pointer-events-none absolute inset-x-0 z-[5] h-[2px] -translate-y-1/2 bg-[var(--now-line)]"
        />
      )}
      <div className="absolute inset-0">
        {timed.map((ev) => (
          <CalendarEventBlock
            key={`${ev.id}-${props.col.dateKey}-${String(ev.startHour)}`}
            ev={ev}
            calendarColor={resolveEventCalendarColor(
              ev,
              props.accountsById,
              props.hiddenAccountIds,
            )}
            startHourBase={props.startHour}
            hourHeight={CALENDAR_WEEK_HOUR_HEIGHT}
            compact
            rsvp={ev.inviteId !== undefined ? props.rsvpById[ev.inviteId] : undefined}
            onClick={() => props.onOpenEventModal(ev.id)}
          />
        ))}
      </div>
    </div>
  );
}

/** Work Week (Mon–Fri) and Week (Mon–Sun) timeline grid with left time axis and positioned blocks. */
export function CalendarPeriodGrid(props: CalendarPeriodGridProps) {
  const useUtc = props.useUtc ?? true;
  const meta = getCalendarMonthMeta(props.nowMs, useUtc);
  const cols = buildPeriodCols({
    nowMs: props.nowMs,
    selectedDay: props.selectedDay,
    todayDayOfMonth: props.todayDayOfMonth,
    count: props.viewMode === "work-week" ? 5 : 7,
    useUtc,
  });
  const gridColsClass = props.viewMode === "work-week" ? "grid-cols-5" : "grid-cols-7";
  const { allDayByDate, timedByDate, hasAllDay, startHour, endHour } = partitionPeriodEvents(
    props.events,
    new Set(cols.map((col) => col.dateKey)),
  );
  const hours = Array.from({ length: endHour - startHour + 1 }, (_, i) => startHour + i);
  const totalHeight = (endHour - startHour) * CALENDAR_WEEK_HOUR_HEIGHT + 4;
  const hasTodayCol = cols.some((col) => col.today);
  const showNowLine = hasTodayCol && meta.nowHour >= startHour && meta.nowHour <= endHour;
  const nowTopPx = (meta.nowHour - startHour) * CALENDAR_WEEK_HOUR_HEIGHT;

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <PeriodHeaderRow
        cols={cols}
        selectedDay={props.selectedDay}
        gridColsClass={gridColsClass}
        onSelectDay={props.onSelectDay}
      />
      {hasAllDay && (
        <PeriodAllDayStrip
          cols={cols}
          allDayByDate={allDayByDate}
          accountsById={props.accountsById}
          hiddenAccountIds={props.hiddenAccountIds}
          rsvpById={props.rsvpById}
          gridColsClass={gridColsClass}
          onOpenEventModal={props.onOpenEventModal}
        />
      )}
      <div className="flex-1 overflow-y-auto pt-3 pb-8">
        <div
          className="relative grid grid-cols-[58px_1fr]"
          style={{ height: `${String(totalHeight)}px` }}
        >
          <PeriodTimeGutter
            hours={hours}
            endHour={endHour}
            showNowPill={showNowLine}
            nowTopPx={nowTopPx}
            nowLabel={meta.nowLabel}
          />
          <div
            className={`relative grid ${gridColsClass} divide-x divide-hairline border-l border-hairline`}
          >
            {cols.map((col) => (
              <PeriodDayColumn
                key={col.key}
                col={col}
                hours={hours}
                startHour={startHour}
                endHour={endHour}
                showNowLine={showNowLine}
                nowTopPx={nowTopPx}
                events={timedByDate.get(col.dateKey) ?? []}
                accountsById={props.accountsById}
                hiddenAccountIds={props.hiddenAccountIds}
                rsvpById={props.rsvpById}
                onOpenEventModal={props.onOpenEventModal}
              />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
