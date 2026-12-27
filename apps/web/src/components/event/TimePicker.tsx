import { useEffect, useId, useRef, useState } from "react";

import { readTypedClock } from "@airdust/shared/timeInText";

import { formatMinute } from "../../lib/event/formTimes.ts";
import type { TimePick } from "../../lib/event/timePicks.ts";
import { HoverGlide } from "../ui/hover-glide.tsx";

const ARROW_STEPS: Readonly<Record<string, number>> = { ArrowDown: 1, ArrowUp: -1 };
const DAY_MINUTES = 24 * 60;
const ROWS_ABOVE_PX = 72;

function fitTypedMinute(typed: string | undefined, wrapAt: number | undefined): number | undefined {
  if (typed === undefined) return undefined;
  const parsed = readTypedClock(typed);
  if (parsed === undefined) return undefined;
  return wrapAt !== undefined && parsed <= wrapAt ? parsed + DAY_MINUTES : parsed;
}

function findStepPick(
  picks: ReadonlyArray<TimePick>,
  exactRow: number,
  baseMinute: number,
  step: number,
): TimePick | undefined {
  if (exactRow >= 0) return picks[Math.min(picks.length - 1, Math.max(0, exactRow + step))];
  if (step > 0) return picks.find((pick) => pick.minute > baseMinute) ?? picks.at(-1);
  return picks.findLast((pick) => pick.minute < baseMinute) ?? picks[0];
}

/** A list of times under a field that takes any other time. A dot marks a time that is taken. */
export function TimePicker(props: {
  readonly minute: number;
  readonly picks: ReadonlyArray<TimePick>;
  readonly wrapAt?: number | undefined;
  readonly isTaken?: ((minute: number) => boolean) | undefined;
  readonly onPick: (minute: number) => void;
}) {
  const { minute, picks, onPick } = props;
  const [typed, setTyped] = useState<string>();
  const [active, setActive] = useState(minute);
  const list = useRef<HTMLDivElement>(null);
  const listId = useId();
  const toRowId = (value: number) => `${listId}-${String(value)}`;

  const typedMinute = fitTypedMinute(typed, props.wrapAt);
  const baseMinute = typedMinute ?? active;
  const exactRow = picks.findIndex((pick) => pick.minute === baseMinute);
  const scrollRow = exactRow >= 0 ? exactRow : picks.findIndex((pick) => pick.minute > baseMinute);

  useEffect(() => {
    const rows = list.current?.querySelectorAll<HTMLElement>("[role=option]");
    const row = rows?.item(scrollRow >= 0 ? scrollRow : picks.length - 1);
    if (row && list.current !== null) list.current.scrollTop = row.offsetTop - ROWS_ABOVE_PX;
  }, [scrollRow, picks.length]);

  const move = (step: number) => {
    const next = findStepPick(picks, exactRow, baseMinute, step);
    if (next === undefined) return;
    setActive(next.minute);
    setTyped(undefined);
  };
  const take = () => {
    const chosen = typed === undefined ? active : typedMinute;
    if (chosen !== undefined) onPick(chosen);
  };

  return (
    <>
      <input
        type="text"
        role="combobox"
        aria-label="Type a time"
        aria-expanded="true"
        aria-controls={listId}
        aria-activedescendant={exactRow >= 0 ? toRowId(baseMinute) : undefined}
        autoComplete="off"
        value={typed ?? formatMinute(active)}
        onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => setTyped(event.target.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          const step = ARROW_STEPS[event.key];
          if (step === undefined && event.key !== "Enter") return;
          event.preventDefault();
          if (step === undefined) take();
          else move(step);
        }}
        className="h-9 w-full rounded-[10px] border-0 bg-soft px-[11px] text-[14px] font-semibold text-ink tabular-nums outline-none focus-visible:outline-none"
      />
      <div
        ref={list}
        id={listId}
        role="listbox"
        aria-label="Times"
        className="relative isolate mt-1 h-[222px] overflow-y-auto"
      >
        <HoverGlide rows="button" className="rounded-[9px] bg-soft" />
        {picks.map((pick) => (
          <button
            key={pick.minute}
            id={toRowId(pick.minute)}
            type="button"
            role="option"
            tabIndex={-1}
            aria-selected={pick.minute === minute}
            onClick={() => onPick(pick.minute)}
            className={`flex h-9 w-full cursor-pointer items-center rounded-[9px] px-[11px] text-[14px] font-medium tabular-nums ${
              pick.minute === baseMinute ? "bg-accent text-accent-fg" : "text-ink"
            }`}
          >
            {pick.label}
            {pick.length !== undefined && (
              <span
                className={`ml-auto text-[12.5px] font-normal ${
                  pick.minute === baseMinute ? "text-accent-fg" : "text-ink-secondary"
                }`}
              >
                {pick.length}
              </span>
            )}
            {props.isTaken?.(pick.minute) === true && (
              <span
                title="You or someone else has something on"
                className="ml-auto h-[7px] w-[7px] rounded-full bg-[var(--flag)]"
              />
            )}
          </button>
        ))}
      </div>
    </>
  );
}
