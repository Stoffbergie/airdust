import { CheckBox } from "../../../ui/controls/check-box.tsx";
import { HoverGlide } from "../../../ui/hover-glide.tsx";
import { Icon } from "../../../ui/icons/icon.tsx";
import type { AccountSummary, CalendarEventItem } from "../../../workspace/workspaceTypes.ts";
import {
  addMonths,
  buildMonthCells,
  formatDateKeyDisplay,
  parseDateKey,
} from "../times/calendarDates.ts";
import { CalendarListButton } from "./CalendarListButton.tsx";
import { nameCalendars } from "./calendarNames.ts";
import { CalendarSidebarGroups } from "./CalendarSidebarGroups.tsx";
import type { useCalendarList } from "./calendarVisibility.ts";

interface CalendarSidebarPaneProps {
  readonly list: ReturnType<typeof useCalendarList>;
  readonly todayDateKey: string;
  readonly selectedDateKey: string;
  readonly events: ReadonlyArray<CalendarEventItem>;
  readonly accounts?: ReadonlyArray<AccountSummary> | undefined;
  readonly onSelectDate: (dateKey: string) => void;
  readonly visibleCals: {
    readonly work: boolean;
    readonly personal: boolean;
    readonly teams: boolean;
  };
  readonly hiddenAccountIds: ReadonlySet<string>;
  readonly onToggleCal: (key: "work" | "personal" | "teams") => void;
  readonly onToggleAccountCal: (accountId: string) => void;
  readonly onSetAccountsVisible: (accountIds: ReadonlyArray<string>, visible: boolean) => void;
}

const FIXTURE_CAL_TOGGLES = [
  { id: "work" as const, label: "Work", color: "#007aff" },
  { id: "personal" as const, label: "Personal", color: "#e08a00" },
  { id: "teams" as const, label: "Teams meetings", color: "#5856d6" },
];

function miniDayClass(selected: boolean, isToday: boolean, out: boolean): string {
  if (selected) return "bg-accent font-semibold text-accent-fg";
  if (isToday) return "bg-surface-selected font-semibold text-ink";
  if (out) return "text-ink-muted/65 hover:bg-surface-hover hover:text-ink-muted";
  return "text-ink hover:bg-surface-hover";
}

function MiniMonthGrid(props: {
  readonly todayDateKey: string;
  readonly selectedDateKey: string;
  readonly datesWithEvents: ReadonlySet<string>;
  readonly onSelectDate: (dateKey: string) => void;
}) {
  const cells = buildMonthCells(props.selectedDateKey);
  return (
    <div className="grid grid-cols-7 gap-0.5 text-center tabular-nums">
      {["M", "T", "W", "T", "F", "S", "S"].map((dow, idx) => (
        <span key={`${dow}-${String(idx)}`} className="py-1 text-[11px] font-medium text-ink-muted">
          {dow}
        </span>
      ))}
      {cells.map((cell) => {
        const isSelected = cell.dateKey === props.selectedDateKey;
        const isToday = cell.dateKey === props.todayDateKey;
        const hasDot = !cell.out && props.datesWithEvents.has(cell.dateKey);
        return (
          <button
            key={cell.dateKey}
            type="button"
            onClick={() => props.onSelectDate(cell.dateKey)}
            aria-label={formatDateKeyDisplay(cell.dateKey)}
            aria-pressed={isSelected}
            className={`relative flex h-[29px] cursor-pointer items-center justify-center rounded-[7px] text-[12.5px] transition-colors ${miniDayClass(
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

function CalendarListContent(props: {
  readonly realCalAccounts: ReadonlyArray<AccountSummary>;
  readonly hasAnyCalendars: boolean;
  readonly visibleCals: CalendarSidebarPaneProps["visibleCals"];
  readonly hiddenAccountIds: ReadonlySet<string>;
  readonly onToggleCal: CalendarSidebarPaneProps["onToggleCal"];
  readonly onToggleAccountCal: CalendarSidebarPaneProps["onToggleAccountCal"];
  readonly onSetAccountsVisible: CalendarSidebarPaneProps["onSetAccountsVisible"];
}) {
  if (props.realCalAccounts.length > 0) {
    return (
      <CalendarSidebarGroups
        calAccounts={props.realCalAccounts}
        hiddenAccountIds={props.hiddenAccountIds}
        onToggleAccountCal={props.onToggleAccountCal}
        onSetAccountsVisible={props.onSetAccountsVisible}
      />
    );
  }
  if (props.hasAnyCalendars) {
    return (
      <>
        {FIXTURE_CAL_TOGGLES.map((cal) => (
          <label
            key={cal.id}
            className="flex cursor-pointer items-center gap-2.5 rounded-[7px] px-2 py-1.5 text-[13px] text-ink"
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

/** Calendar mini-month picker and collapsible account-grouped calendar toggles. */
export function CalendarSidebarPane({
  list,
  todayDateKey,
  selectedDateKey,
  events,
  accounts = [],
  onSelectDate,
  visibleCals,
  hiddenAccountIds,
  onToggleCal,
  onToggleAccountCal,
  onSetAccountsVisible,
}: CalendarSidebarPaneProps) {
  const month = parseDateKey(selectedDateKey);
  const datesWithEvents = new Set(events.map((ev) => ev.dateKey));
  const realCalAccounts = nameCalendars(accounts).filter(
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
      <header className="airdust-drag-region flex h-[54px] shrink-0 items-center justify-between border-b border-hairline pr-3 pl-[18px]">
        <div className="flex min-w-0 items-baseline gap-2">
          <h1 className="text-[18px] font-[650] tracking-[-0.02em] text-ink">{month.monthName}</h1>
          <span className="truncate text-[13px] text-ink-muted tabular-nums">
            {String(month.year)}
          </span>
        </div>
        <div className="inline-flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            onClick={() => onSelectDate(addMonths(selectedDateKey, -1))}
            aria-label="Previous month"
            className="inline-flex h-[26px] w-[26px] cursor-pointer items-center justify-center rounded-[6px] text-[var(--toolbar-icon)] hover:bg-surface-selected hover:text-ink"
          >
            <Icon name="chevron-left" size="small" />
          </button>
          <button
            type="button"
            onClick={() => onSelectDate(addMonths(selectedDateKey, 1))}
            aria-label="Next month"
            className="inline-flex h-[26px] w-[26px] cursor-pointer items-center justify-center rounded-[6px] text-[var(--toolbar-icon)] hover:bg-surface-selected hover:text-ink"
          >
            <Icon name="chevron-right" size="small" />
          </button>
          <CalendarListButton list={list} />
        </div>
      </header>

      <div className="flex flex-1 flex-col overflow-y-auto">
        <div className="px-3.5 py-4">
          <MiniMonthGrid
            todayDateKey={todayDateKey}
            selectedDateKey={selectedDateKey}
            datesWithEvents={datesWithEvents}
            onSelectDate={onSelectDate}
          />
        </div>

        <div className="relative isolate border-t border-hairline px-3.5 py-4">
          <HoverGlide
            rows="label, [data-calendar-group]"
            className="rounded-[7px] bg-surface-hover"
          />
          <div className="px-1.5 pb-1.5 text-[11.5px] font-medium text-ink-muted">Calendars</div>
          <CalendarListContent
            realCalAccounts={realCalAccounts}
            hasAnyCalendars={hasAnyCalendars}
            visibleCals={visibleCals}
            hiddenAccountIds={hiddenAccountIds}
            onToggleCal={onToggleCal}
            onToggleAccountCal={onToggleAccountCal}
            onSetAccountsVisible={onSetAccountsVisible}
          />
        </div>
      </div>
    </section>
  );
}
