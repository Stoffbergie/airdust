import { ChevronLeft, ChevronRight } from "lucide-react";

import { buildMonthCells, getCalendarMonthMeta } from "../lib/calendarDates.ts";
import type { AccountSummary, CalendarEventItem } from "../lib/workspaceTypes.ts";
import { CheckBox } from "./ui/check-box.tsx";

interface CalendarSidebarPaneProps {
  readonly nowMs: number;
  readonly useUtc?: boolean | undefined;
  readonly todayDayOfMonth: number;
  readonly selectedDay: number;
  readonly events: ReadonlyArray<CalendarEventItem>;
  readonly accounts?: ReadonlyArray<AccountSummary> | undefined;
  readonly onSelectDay: (day: number) => void;
  readonly visibleCals: {
    readonly work: boolean;
    readonly personal: boolean;
    readonly teams: boolean;
  };
  readonly hiddenAccountIds: ReadonlySet<string>;
  readonly onToggleCal: (key: "work" | "personal" | "teams") => void;
  readonly onToggleAccountCal: (accountId: string) => void;
}

const FIXTURE_CAL_TOGGLES = [
  { id: "work" as const, label: "Work", color: "#007aff" },
  { id: "personal" as const, label: "Personal", color: "#ff9500" },
  { id: "teams" as const, label: "Teams meetings", color: "#5856d6" },
];

function miniDayClass(selected: boolean, isToday: boolean, out: boolean): string {
  if (selected) return "bg-accent font-semibold text-accent-fg";
  if (isToday) return "bg-surface-selected font-semibold text-ink";
  if (out) return "text-ink-muted/65";
  return "text-ink hover:bg-surface-hover";
}

function MiniMonthGrid(props: {
  readonly nowMs: number;
  readonly useUtc: boolean;
  readonly todayDayOfMonth: number;
  readonly selectedDay: number;
  readonly daysWithEvents: ReadonlySet<number>;
  readonly onSelectDay: (day: number) => void;
}) {
  const meta = getCalendarMonthMeta(props.nowMs, props.useUtc);
  const cells = buildMonthCells(props.nowMs, props.useUtc);
  return (
    <div className="grid grid-cols-7 gap-0.5 text-center tabular-nums">
      {["M", "T", "W", "T", "F", "S", "S"].map((dow, idx) => (
        <span key={`${dow}-${String(idx)}`} className="py-1 text-[11px] font-medium text-ink-muted">
          {dow}
        </span>
      ))}
      {cells.map((cell) => {
        const isSelected = !cell.out && cell.day === props.selectedDay;
        const isToday = !cell.out && cell.day === props.todayDayOfMonth;
        const hasDot = !cell.out && props.daysWithEvents.has(cell.day);
        return (
          <button
            key={cell.key}
            type="button"
            disabled={cell.out}
            onClick={() => props.onSelectDay(cell.day)}
            aria-label={`${meta.monthName} ${String(cell.day)}, ${String(meta.year)}`}
            aria-pressed={isSelected}
            className={`relative flex h-[29px] cursor-pointer items-center justify-center rounded-[7px] text-[12.5px] transition-colors disabled:cursor-default ${miniDayClass(
              isSelected,
              isToday,
              cell.out,
            )}`}
          >
            {cell.day}
            {hasDot && !isSelected && (
              <span className="absolute bottom-[3px] h-[3px] w-[3px] rounded-full bg-ink-muted" />
            )}
          </button>
        );
      })}
    </div>
  );
}

function groupCalendarsBySource(
  calAccounts: ReadonlyArray<AccountSummary>,
): Array<{ readonly source: string; readonly items: Array<AccountSummary> }> {
  const groups = new Map<string, Array<AccountSummary>>();
  for (const acc of calAccounts) {
    const key = acc.label.trim() || "Calendars";
    const list = groups.get(key) ?? [];
    list.push(acc);
    groups.set(key, list);
  }
  return Array.from(groups.entries()).map(([source, items]) => ({ source, items }));
}

function LiveCalendarGroups(props: {
  readonly calAccounts: ReadonlyArray<AccountSummary>;
  readonly hiddenAccountIds: ReadonlySet<string>;
  readonly onToggleAccountCal: (accountId: string) => void;
}) {
  const groups = groupCalendarsBySource(props.calAccounts);
  return (
    <div className="space-y-3">
      {groups.map((group) => (
        <div key={group.source}>
          <div className="truncate px-2 pb-1 text-[11px] font-medium text-ink-muted">
            {group.source}
          </div>
          {group.items.map((cal) => {
            const checked = !props.hiddenAccountIds.has(cal.id);
            const fallbackColor = cal.isPersonal ? "#ff9500" : "#007aff";
            return (
              <label
                key={cal.id}
                title={`${cal.displayName} · ${group.source}`}
                className="flex cursor-pointer items-center gap-2.5 rounded-[7px] px-2 py-1 text-[13px] text-ink hover:bg-surface-hover"
              >
                <CheckBox
                  checked={checked}
                  onChange={() => props.onToggleAccountCal(cal.id)}
                  label={cal.displayName}
                  accentColor={cal.color ?? fallbackColor}
                />
                <span className="truncate">{cal.displayName}</span>
              </label>
            );
          })}
        </div>
      ))}
    </div>
  );
}

function CalendarListContent(props: {
  readonly realCalAccounts: ReadonlyArray<AccountSummary>;
  readonly hasAnyCalendars: boolean;
  readonly visibleCals: CalendarSidebarPaneProps["visibleCals"];
  readonly hiddenAccountIds: ReadonlySet<string>;
  readonly onToggleCal: CalendarSidebarPaneProps["onToggleCal"];
  readonly onToggleAccountCal: CalendarSidebarPaneProps["onToggleAccountCal"];
}) {
  if (props.realCalAccounts.length > 0) {
    return (
      <LiveCalendarGroups
        calAccounts={props.realCalAccounts}
        hiddenAccountIds={props.hiddenAccountIds}
        onToggleAccountCal={props.onToggleAccountCal}
      />
    );
  }
  if (props.hasAnyCalendars) {
    return (
      <>
        {FIXTURE_CAL_TOGGLES.map((cal) => (
          <label
            key={cal.id}
            className="flex cursor-pointer items-center gap-2.5 rounded-[7px] px-2 py-1.5 text-[13px] text-ink hover:bg-surface-hover"
          >
            <CheckBox
              checked={props.visibleCals[cal.id]}
              onChange={() => props.onToggleCal(cal.id)}
              label={cal.label}
              accentColor={cal.color}
            />
            <span>{cal.label}</span>
          </label>
        ))}
      </>
    );
  }
  return <div className="px-2 py-1 text-[12.5px] text-ink-muted">No calendars connected.</div>;
}

/** Calendar mini-month picker and real per-calendar source-grouped color toggles. */
export function CalendarSidebarPane({
  nowMs,
  useUtc = false,
  todayDayOfMonth,
  selectedDay,
  events,
  accounts = [],
  onSelectDay,
  visibleCals,
  hiddenAccountIds,
  onToggleCal,
  onToggleAccountCal,
}: CalendarSidebarPaneProps) {
  const meta = getCalendarMonthMeta(nowMs, useUtc);
  const daysWithEvents = new Set(events.map((ev) => ev.dayOfMonth));
  const realCalAccounts = accounts.filter(
    (a) =>
      a.source === "calendar" &&
      a.enabled &&
      a.id !== "calendar:work" &&
      a.id !== "calendar:personal",
  );
  const hasAnyCalendars =
    realCalAccounts.length > 0 ||
    events.length > 0 ||
    accounts.some((a) => a.source === "calendar" || a.source === "teams");

  return (
    <section className="airdust-sheet-list flex min-w-0 flex-col overflow-hidden">
      <header className="flex h-[54px] shrink-0 items-center justify-between border-b border-hairline pr-3 pl-[18px]">
        <div className="flex items-baseline gap-2">
          <h1 className="text-[18px] font-[650] tracking-[-0.02em] text-ink">{meta.monthName}</h1>
          <span className="text-[13px] text-ink-muted tabular-nums">{String(meta.year)}</span>
        </div>
        <div className="inline-flex items-center gap-0.5">
          <button
            type="button"
            onClick={() => onSelectDay(Math.max(1, selectedDay - 1))}
            aria-label="Previous day"
            className="inline-flex h-[26px] w-[26px] cursor-pointer items-center justify-center rounded-[6px] text-[var(--toolbar-icon)] hover:bg-surface-selected hover:text-ink"
          >
            <ChevronLeft size={14} strokeWidth={2.1} />
          </button>
          <button
            type="button"
            onClick={() => onSelectDay(Math.min(meta.daysInMonth, selectedDay + 1))}
            aria-label="Next day"
            className="inline-flex h-[26px] w-[26px] cursor-pointer items-center justify-center rounded-[6px] text-[var(--toolbar-icon)] hover:bg-surface-selected hover:text-ink"
          >
            <ChevronRight size={14} strokeWidth={2.1} />
          </button>
        </div>
      </header>

      <div className="flex flex-1 flex-col gap-5 overflow-y-auto px-3.5 py-4">
        <MiniMonthGrid
          nowMs={nowMs}
          useUtc={useUtc}
          todayDayOfMonth={todayDayOfMonth}
          selectedDay={selectedDay}
          daysWithEvents={daysWithEvents}
          onSelectDay={onSelectDay}
        />

        <div className="border-t border-hairline pt-4">
          <div className="px-2 pb-1.5 text-[11.5px] font-medium text-ink-muted">Calendars</div>
          <CalendarListContent
            realCalAccounts={realCalAccounts}
            hasAnyCalendars={hasAnyCalendars}
            visibleCals={visibleCals}
            hiddenAccountIds={hiddenAccountIds}
            onToggleCal={onToggleCal}
            onToggleAccountCal={onToggleAccountCal}
          />
        </div>
      </div>
    </section>
  );
}
