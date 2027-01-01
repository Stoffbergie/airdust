import { type KeyboardEvent, type ReactNode, useId } from "react";

import type { SnoozePresetView } from "@airdust/contracts";

import {
  type DayTime,
  formatMinutes,
  isPast,
  onDay,
  toDayTime,
} from "../../../ui/behaviour/dayTime.ts";
import { ClashLine } from "../../../ui/clash-line.tsx";
import { DayTimeBar } from "../../../ui/day-time-bar.tsx";
import { HoverGlide } from "../../../ui/hover-glide.tsx";
import { Icon } from "../../../ui/icons/icon.tsx";
import { addDays, formatDayName } from "../../calendar/times/calendarDates.ts";
import { readTypedMoment } from "../../calendar/times/typedTime.ts";
import {
  describeMoment,
  describeTimeOnDay,
  findEarliest,
  readSnoozeDay,
  type SnoozeSurroundings,
  TYPING_HINT,
} from "./snoozeDay.ts";
import { useMonthEvents } from "./useSnoozeData.ts";

const MORNING = 9 * 60;
const OWN_TIME = "own";
const PICK_DATE = "pick-date";

/** What was done in the list so far, which is still there on the way back from the month. */
export interface SnoozeSearch {
  readonly text: string;
  /** Where the knob was dragged to, which goes before what is typed. */
  readonly dragged?: DayTime;
  readonly activeId?: string | undefined;
}

interface SnoozeListProps extends SnoozeSurroundings {
  readonly search: SnoozeSearch;
  readonly onSearch: (search: SnoozeSearch) => void;
  readonly presets: ReadonlyArray<SnoozePresetView>;
  readonly onChoose: (label: string, moment: DayTime) => void;
  readonly onChoosePreset: (preset: SnoozePresetView) => void;
  readonly onPickDate: (from: DayTime) => void;
}

interface SnoozeRow {
  readonly id: string;
  readonly label: string;
  readonly detail: string;
  readonly moment: DayTime;
  readonly onChoose: () => void;
}

/** The day of the highlighted time, with a knob to move it. */
function ChosenDay(props: {
  readonly moment: DayTime;
  readonly around: SnoozeSurroundings;
  readonly onMove: (moment: DayTime) => void;
}) {
  const { moment, around, onMove } = props;
  const { now } = around;
  const events = useMonthEvents(moment.dateKey, around.revision);
  const day = readSnoozeDay(moment, events, around);
  return (
    <div className="border-t border-hairline bg-ink/3 px-[17px] pt-3 pb-2">
      <div className="mb-6 text-[13px] leading-[18px] font-semibold">
        {formatDayName(moment.dateKey, now.dateKey)}
      </div>
      <DayTimeBar
        minutes={moment.minutes}
        blocks={day.bars}
        valueText={describeMoment(moment, now)}
        labels="time"
        earliest={findEarliest(moment.dateKey, now)}
        onChange={(minutes) => onMove(onDay(moment.dateKey, minutes))}
      />
      <ClashLine size="sm" {...describeTimeOnDay(moment.minutes, day, around)} />
    </div>
  );
}

interface OptionRowProps {
  readonly id: string;
  readonly isActive: boolean;
  readonly isDisabled?: boolean;
  readonly onPoint: () => void;
  readonly onChoose: () => void;
  readonly children: ReactNode;
}

function OptionRow(props: OptionRowProps) {
  return (
    <button
      id={props.id}
      type="button"
      role="option"
      tabIndex={-1}
      aria-selected={props.isActive}
      disabled={props.isDisabled}
      onPointerMove={props.isActive ? undefined : props.onPoint}
      onClick={props.onChoose}
      className="flex h-[38px] w-full cursor-pointer items-center justify-between gap-3 rounded-[9px] px-[11px] text-left disabled:cursor-default"
    >
      {props.children}
    </button>
  );
}

function TimeRow({
  row,
  ...option
}: Omit<OptionRowProps, "children" | "onChoose"> & { readonly row: SnoozeRow }) {
  return (
    <OptionRow {...option} onChoose={row.onChoose}>
      <span className="truncate font-medium" title={row.label}>
        {row.label}
      </span>
      <span className="shrink-0 text-[13px] text-ink-muted tabular-nums">{row.detail}</span>
    </OptionRow>
  );
}

/** The times to choose from: the typed or dragged one, then what fits the day. */
function listRows(props: SnoozeListProps): ReadonlyArray<SnoozeRow> {
  const { now, clock, presets } = props;
  const { text, dragged } = props.search;
  const typed = readTypedMoment(text, clock, { dateKey: now.dateKey, minutes: MORNING });
  const own = dragged ?? typed;
  const words = text.trim().toLowerCase();
  const matching = presets.filter((preset) => preset.label.toLowerCase().includes(words));
  const presetRows = (typed === undefined ? matching : []).map((preset) => ({
    id: preset.id,
    label: preset.label,
    detail: preset.detail,
    moment: toDayTime(preset.wakeAt, clock.useUtc),
    onChoose: () => props.onChoosePreset(preset),
  }));
  if (own === undefined) return presetRows;
  const ownRow = {
    id: OWN_TIME,
    label: formatDayName(own.dateKey, now.dateKey),
    detail: formatMinutes(own.minutes),
    moment: own,
    onChoose: () => props.onChoose(describeMoment(own, now), own),
  };
  return [ownRow, ...presetRows];
}

/** The times to snooze until that fit the day, and a field that reads a typed time. */
export function SnoozeList(props: SnoozeListProps) {
  const { now, clock, search, onSearch } = props;
  const { text } = search;
  const listId = useId();
  const rows = listRows(props);
  const isUnclear = text.trim() !== "" && rows.length === 0;
  const open = rows.filter((row) => row.id === OWN_TIME || !isPast(row.moment, clock));
  const ids = [...open.map((row) => row.id), PICK_DATE];
  const shownActiveId = ids.find((id) => id === search.activeId) ?? ids[0] ?? PICK_DATE;
  const activeRow = rows.find((row) => row.id === shownActiveId);
  const tomorrowMorning = { dateKey: addDays(now.dateKey, 1), minutes: MORNING };
  const moment = (activeRow ?? rows[0])?.moment ?? tomorrowMorning;
  const activate = (activeId: string | undefined) => onSearch({ ...search, activeId });
  const pickDate = () => {
    activate(undefined);
    props.onPickDate(rows.find((row) => row.id === OWN_TIME)?.moment ?? tomorrowMorning);
  };

  function chooseActive(): void {
    if (activeRow === undefined) pickDate();
    else if (!isPast(activeRow.moment, clock)) activeRow.onChoose();
  }

  function onKeyDown(event: KeyboardEvent): void {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      const index = ids.indexOf(shownActiveId);
      activate(ids[(index + step + ids.length) % ids.length] ?? PICK_DATE);
    } else if (event.key === "Escape" && text !== "") {
      event.preventDefault();
      onSearch({ text: "" });
    }
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        chooseActive();
      }}
    >
      <div className="p-1.5">
        <input
          type="text"
          role="combobox"
          aria-expanded="true"
          aria-controls={listId}
          aria-activedescendant={`${listId}-${shownActiveId}`}
          aria-label="Type a day and time"
          autoComplete="off"
          placeholder="Friday 3pm"
          value={text}
          onChange={(event) => onSearch({ text: event.target.value })}
          onKeyDown={onKeyDown}
          className="mb-1 h-[38px] w-full rounded-[10px] bg-ink/5 px-[11px] text-ink outline-none placeholder:text-ink-muted"
        />
        {isUnclear && (
          <p role="status" className="flex h-[38px] items-center px-[11px] text-ink-muted">
            {TYPING_HINT}
          </p>
        )}
        <div id={listId} role="listbox" aria-label="Snooze until" className="relative isolate">
          <HoverGlide follows="active" className="rounded-[9px] bg-surface-selected" />
          {rows.map((row) => (
            <TimeRow
              key={row.id}
              id={`${listId}-${row.id}`}
              row={row}
              isActive={row.id === shownActiveId}
              isDisabled={isPast(row.moment, clock)}
              onPoint={() => activate(row.id)}
            />
          ))}
          <OptionRow
            id={`${listId}-${PICK_DATE}`}
            isActive={shownActiveId === PICK_DATE}
            onPoint={() => activate(PICK_DATE)}
            onChoose={pickDate}
          >
            <span className="flex items-center gap-2.5 text-ink-secondary">
              <Icon name="calendar" size="small" className="text-ink-muted" />
              Pick date &amp; time…
            </span>
          </OptionRow>
        </div>
      </div>
      {!isUnclear && (
        <ChosenDay
          moment={moment}
          around={props}
          onMove={(dragged) =>
            onSearch({
              text: text === "" ? "" : describeMoment(dragged, now),
              dragged,
              activeId: OWN_TIME,
            })
          }
        />
      )}
    </form>
  );
}
