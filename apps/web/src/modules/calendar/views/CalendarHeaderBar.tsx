import { ActionButton } from "../../../ui/controls/action-button.tsx";
import { IconButton } from "../../../ui/controls/icon-button.tsx";
import { SegmentedTabs } from "../../../ui/controls/segmented-tabs.tsx";
import { HeaderWords } from "../../../ui/header-words.tsx";
import { Icon } from "../../../ui/icons/icon.tsx";
import { IconTooltip } from "../../../ui/popups/icon-tooltip.tsx";
import type { CalendarViewMode } from "../../../workspace/workspaceTypes.ts";
import {
  addDays,
  formatCalendarPeriodHeading,
  formatLocalGmtOffset,
} from "../times/calendarDates.ts";
import { CalendarListButton } from "./CalendarListButton.tsx";
import type { useCalendarList, useTodoColumn } from "./calendarVisibility.ts";

interface CalendarHeaderBarProps {
  readonly list: ReturnType<typeof useCalendarList>;
  /** Left out when Reminders is switched off. */
  readonly todo?: ReturnType<typeof useTodoColumn> | undefined;
  readonly viewMode: CalendarViewMode;
  readonly selectedDateKey: string;
  readonly todayDateKey: string;
  readonly useUtc: boolean;
  readonly onSelectDate: (dateKey: string) => void;
  readonly onChangeViewMode: (mode: CalendarViewMode) => void;
  readonly onOpenSearch: () => void;
  readonly onNewEvent: (() => void) | undefined;
}

const VIEW_OPTIONS: ReadonlyArray<{ readonly value: CalendarViewMode; readonly label: string }> = [
  { value: "day", label: "Day" },
  { value: "work-week", label: "Work Week" },
  { value: "week", label: "Week" },
];

/** Names the shown period and moves it by a day or a week. */
export function CalendarHeaderBar(props: CalendarHeaderBarProps) {
  const step = props.viewMode === "day" ? 1 : 7;
  const heading = formatCalendarPeriodHeading({
    selectedDateKey: props.selectedDateKey,
    todayDateKey: props.todayDateKey,
    viewMode: props.viewMode,
  });

  return (
    <header className="airdust-drag-region @container shrink-0 border-b border-hairline">
      <div className="flex h-[53px] items-center justify-between gap-2 px-[26px] @max-[520px]:px-3">
        <div className="flex min-w-[140px] items-center gap-2.5 @max-[520px]:min-w-0 @max-[520px]:shrink-0">
          {!props.list.isOpen && <CalendarListButton list={props.list} />}
          <h2 className="truncate text-[17px] font-[650] tracking-[-0.02em] whitespace-nowrap text-ink @max-[520px]:hidden">
            {heading}
            {props.viewMode === "day" && (
              <span className="ml-2 text-[12px] font-normal tracking-normal text-ink-muted tabular-nums">
                {formatLocalGmtOffset(props.selectedDateKey, props.useUtc)}
              </span>
            )}
          </h2>
          <div className="inline-flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              onClick={() => props.onSelectDate(addDays(props.selectedDateKey, -step))}
              aria-label="Previous"
              className="inline-flex h-[26px] w-[26px] cursor-pointer items-center justify-center rounded-[6px] text-[var(--toolbar-icon)] hover:bg-surface-selected hover:text-ink"
            >
              <Icon name="chevron-left" size="small" />
            </button>
            <ActionButton
              tone="soft"
              size="sm"
              onClick={() => props.onSelectDate(props.todayDateKey)}
            >
              Today
            </ActionButton>
            <button
              type="button"
              onClick={() => props.onSelectDate(addDays(props.selectedDateKey, step))}
              aria-label="Next"
              className="inline-flex h-[26px] w-[26px] cursor-pointer items-center justify-center rounded-[6px] text-[var(--toolbar-icon)] hover:bg-surface-selected hover:text-ink"
            >
              <Icon name="chevron-right" size="small" />
            </button>
          </div>
        </div>

        <HeaderWords page="calendar" />
        <div className="inline-flex shrink-0 items-center gap-2 @max-[520px]:gap-0.5">
          <SegmentedTabs
            value={props.viewMode}
            onChange={props.onChangeViewMode}
            options={VIEW_OPTIONS}
            ariaLabel="Calendar view mode"
          />
          {props.onNewEvent !== undefined && (
            <IconTooltip label="New event">
              <button
                type="button"
                onClick={props.onNewEvent}
                aria-label="New event"
                className="airdust-press inline-flex h-[30px] w-[30px] cursor-pointer items-center justify-center rounded-[7px] text-[var(--toolbar-icon)] hover:bg-surface-selected hover:text-ink"
              >
                <Icon name="plus" />
              </button>
            </IconTooltip>
          )}
          <IconTooltip label="Search calendar" shortcut="⌘K">
            <button
              type="button"
              onClick={props.onOpenSearch}
              aria-label="Search calendar"
              className="airdust-press inline-flex h-[30px] w-[30px] cursor-pointer items-center justify-center rounded-[7px] text-[var(--toolbar-icon)] hover:bg-surface-selected hover:text-ink @max-[520px]:hidden"
            >
              <Icon name="search" />
            </button>
          </IconTooltip>
          {props.todo !== undefined && (
            <IconButton
              label={props.todo.isOpen ? "Hide to do" : "Show to do"}
              isPressed={props.todo.isOpen}
              onClick={props.todo.toggle}
            >
              <Icon name="reminders" />
            </IconButton>
          )}
        </div>
      </div>
    </header>
  );
}
