import type { KeyboardEvent, PointerEvent } from "react";

import { formatMinutes } from "../../lib/dayTime.ts";

const FROM = 8 * 60;
const UNTIL = 20 * 60;
const STEP = 15;
const KNOB_PX = 18;
const KEY_STEPS: Readonly<Record<string, number>> = {
  ArrowLeft: -1,
  ArrowDown: -1,
  ArrowRight: 1,
  ArrowUp: 1,
};
const LABELLED_MINUTES = [FROM, FROM + 4 * 60, FROM + 8 * 60, UNTIL];

interface DayTimeBarProps {
  readonly minutes: number;
  /** What is planned that day, in minutes after midnight. */
  readonly blocks: ReadonlyArray<{
    readonly id: string;
    readonly title: string;
    readonly from: number;
    readonly until: number;
    readonly color: string;
  }>;
  /** The chosen time in words, for a screen reader. */
  readonly valueText: string;
  /** Shows the chosen time above the knob, or the hours of the day below the bar. */
  readonly labels: "time" | "hours";
  /** The first time that can be chosen. Once that is after the bar, the knob stands still. */
  readonly earliest: number;
  readonly onChange: (minutes: number) => void;
}

function keepOnBar(minutes: number): number {
  return Math.max(FROM, Math.min(UNTIL, minutes));
}

function toPercent(minutes: number): number {
  return ((keepOnBar(minutes) - FROM) / (UNTIL - FROM)) * 100;
}

function HourLabels() {
  return (
    <div className="relative h-3.5 text-[10.5px] leading-3.5 text-ink-muted tabular-nums">
      {LABELLED_MINUTES.map((minutes) => {
        const percent = toPercent(minutes);
        return (
          <span
            key={minutes}
            className="absolute"
            style={{
              left: `${String(percent)}%`,
              transform: `translateX(${String(-percent)}%)`,
            }}
          >
            {formatMinutes(minutes)}
          </span>
        );
      })}
    </div>
  );
}

/** The quarter before or after a time, also when that is between two quarters. */
function stepQuarter(minutes: number, step: number): number {
  const quarter = minutes / STEP;
  return (step > 0 ? Math.floor(quarter) + 1 : Math.ceil(quarter) - 1) * STEP;
}

/** A day from 08:00 to 20:00 with what is planned on it, and a knob to choose a time. */
export function DayTimeBar(props: DayTimeBarProps) {
  const { minutes, blocks, valueText, labels, earliest, onChange } = props;
  const percent = toPercent(minutes);
  const canMove = earliest <= UNTIL;

  function moveTo(next: number): void {
    const kept = Math.max(earliest, keepOnBar(next));
    if (kept !== minutes) onChange(kept);
  }

  function moveByKey(event: KeyboardEvent): void {
    const step = KEY_STEPS[event.key];
    if (step === undefined) return;
    event.preventDefault();
    const next = keepOnBar(stepQuarter(minutes, step));
    const isThatWay = step > 0 ? next > minutes : next < minutes;
    if (isThatWay) moveTo(next);
  }

  function nameBlockBelow(event: PointerEvent<HTMLInputElement>): void {
    const bar = event.currentTarget.getBoundingClientRect();
    const share = (event.clientX - bar.left - KNOB_PX / 2) / (bar.width - KNOB_PX);
    const time = FROM + share * (UNTIL - FROM);
    const block = blocks.find(({ from, until }) => from <= time && time < until);
    event.currentTarget.title =
      block === undefined ? "" : `${block.title}, ${formatMinutes(block.from)}`;
  }

  return (
    <div>
      <div className="relative h-7 touch-none">
        <div className="absolute inset-x-0 inset-y-[11px] overflow-hidden rounded-[3px] bg-ink/9">
          {blocks.map((block) => (
            <span
              key={block.id}
              style={{
                left: `${String(toPercent(block.from))}%`,
                width: `${String(toPercent(block.until) - toPercent(block.from))}%`,
                background: block.color,
              }}
              className="absolute inset-y-0 rounded-[3px] opacity-75"
            />
          ))}
        </div>
        <input
          type="range"
          min={FROM}
          max={UNTIL}
          value={keepOnBar(minutes)}
          disabled={!canMove}
          aria-label="Time"
          aria-valuetext={valueText}
          onChange={(event) => moveTo(Math.round(Number(event.target.value) / STEP) * STEP)}
          onKeyDown={moveByKey}
          onPointerMove={nameBlockBelow}
          className="peer absolute inset-y-0 -left-[9px] z-10 m-0 h-full w-[calc(100%+18px)] cursor-grab appearance-none opacity-0 active:cursor-grabbing disabled:cursor-default [&::-webkit-slider-thumb]:h-7 [&::-webkit-slider-thumb]:w-[18px] [&::-webkit-slider-thumb]:appearance-none"
        />
        <span
          aria-hidden="true"
          style={{ transform: `translateX(${String(percent)}%)` }}
          className="group pointer-events-none absolute inset-0 transition-transform duration-[180ms] ease-out peer-active:transition-none peer-focus-visible:[&>i]:outline-2"
        >
          <i className="absolute top-[5px] -left-[9px] flex h-[18px] w-[18px] items-center justify-center rounded-full bg-[var(--sheet-canvas)] shadow-[0_0_0_1px_var(--hairline-strong),var(--shadow-chip)] outline-offset-2 outline-[var(--focus-ring)]">
            <span className="h-2 w-2 rounded-full bg-ink" />
          </i>
          {labels === "time" && (
            <b className="absolute -top-3 left-0 -translate-x-1/2 text-[11.5px] leading-4 font-semibold text-ink tabular-nums">
              {formatMinutes(minutes)}
            </b>
          )}
        </span>
      </div>
      {labels === "hours" && <HourLabels />}
    </div>
  );
}
