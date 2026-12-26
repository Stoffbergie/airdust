import { Calendar } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useId, useState } from "react";

import type { SnoozePresetView } from "@airdust/contracts";

import { addDays, formatDayName } from "../lib/calendarDates.ts";
import { type DayTime, formatMinutes, isPast, toDayTime } from "../lib/dayTime.ts";
import {
  describeMoment,
  describeTimeOnDay,
  readSnoozeDay,
  type SnoozeSurroundings,
} from "../lib/snoozeDay.ts";
import { readTypedMoment } from "../lib/typedTime.ts";
import { useMonthEvents } from "../lib/useSnoozeData.ts";
import { ClashLine } from "./ui/clash-line.tsx";
import { DayTimeBar } from "./ui/day-time-bar.tsx";

const MORNING = 9 * 60;
const STEP = 15;
const OWN_TIME = "own";
const PICK_DATE = "pick-date";

interface SnoozeListProps extends SnoozeSurroundings {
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
  const earliest = moment.dateKey === now.dateKey ? now.minutes + STEP : 0;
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
        onChange={(minutes) => onMove({ ...moment, minutes: Math.max(earliest, minutes) })}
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
      className={`flex h-[38px] w-full cursor-pointer items-center justify-between gap-3 rounded-[9px] px-[11px] text-left disabled:cursor-default ${
        props.isActive ? "bg-surface-selected" : ""
      }`}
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
function listRows(
  props: SnoozeListProps,
  text: string,
  dragged: DayTime | null,
): ReadonlyArray<SnoozeRow> {
  const { now, clock, presets } = props;
  const typed = readTypedMoment(text, now, { dateKey: now.dateKey, minutes: MORNING });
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
  const { now, clock } = props;
  const listId = useId();
  const [text, setText] = useState("");
  const [dragged, setDragged] = useState<DayTime | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);

  const rows = listRows(props, text, dragged);
  const isUnclear = text.trim() !== "" && rows.length === 0;
  const ids = [...rows.map((row) => row.id), PICK_DATE];
  const shownActiveId = ids.find((id) => id === activeId) ?? ids[0];
  const activeRow = rows.find((row) => row.id === shownActiveId);
  const tomorrowMorning = { dateKey: addDays(now.dateKey, 1), minutes: MORNING };
  const moment = (activeRow ?? rows[0])?.moment ?? tomorrowMorning;
  const pickDate = () =>
    props.onPickDate(rows.find((row) => row.id === OWN_TIME)?.moment ?? tomorrowMorning);

  function startOver(nextText: string): void {
    setText(nextText);
    setDragged(null);
    setActiveId(null);
  }

  function chooseActive(): void {
    if (isUnclear) return;
    if (activeRow === undefined) pickDate();
    else if (!isPast(activeRow.moment, clock)) activeRow.onChoose();
  }

  function onKeyDown(event: KeyboardEvent): void {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      const index = ids.indexOf(shownActiveId ?? PICK_DATE);
      setActiveId(ids[(index + step + ids.length) % ids.length] ?? null);
    } else if (event.key === "Escape" && text !== "") {
      event.preventDefault();
      startOver("");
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
          aria-activedescendant={isUnclear ? undefined : `${listId}-${shownActiveId ?? PICK_DATE}`}
          aria-label="Type a day and time"
          autoComplete="off"
          placeholder="Friday 3pm"
          value={text}
          onChange={(event) => startOver(event.target.value)}
          onKeyDown={onKeyDown}
          className="mb-1 h-[38px] w-full rounded-[10px] bg-ink/5 px-[11px] text-ink outline-none placeholder:text-ink-muted"
        />
        {isUnclear && (
          <p role="status" className="flex h-[38px] items-center px-[11px] text-ink-muted">
            Try “tomorrow 9:30” or “in 2 hours”
          </p>
        )}
        <div id={listId} role="listbox" aria-label="Snooze until">
          {rows.map((row) => (
            <TimeRow
              key={row.id}
              id={`${listId}-${row.id}`}
              row={row}
              isActive={row.id === shownActiveId}
              isDisabled={isPast(row.moment, clock)}
              onPoint={() => setActiveId(row.id)}
            />
          ))}
          <OptionRow
            id={`${listId}-${PICK_DATE}`}
            isActive={shownActiveId === PICK_DATE && !isUnclear}
            onPoint={() => setActiveId(PICK_DATE)}
            onChoose={pickDate}
          >
            <span className="flex items-center gap-2.5 text-ink-secondary">
              <Calendar size={15} strokeWidth={1.85} className="text-ink-muted" />
              Pick date &amp; time…
            </span>
          </OptionRow>
        </div>
      </div>
      {!isUnclear && (
        <ChosenDay
          moment={moment}
          around={props}
          onMove={(moved) => {
            setDragged(moved);
            setActiveId(OWN_TIME);
          }}
        />
      )}
    </form>
  );
}
