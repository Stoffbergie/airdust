import { formatClock } from "@airdust/shared/inboxTime";

import { toDateKey } from "../../lib/calendarDates.ts";
import { nameMoment } from "../../lib/event/formTimes.ts";

/** A few times that suit, one click away. */
export function GoodTimes(props: {
  /** `Good times`, or what is known when the times of someone are not. */
  readonly label: string;
  readonly starts: ReadonlyArray<number>;
  readonly chosen: number;
  readonly todayKey: string;
  readonly useUtc: boolean;
  /** Names the time alone when the day is the one on screen. */
  readonly dateKey?: string | undefined;
  readonly onPick: (startAt: number) => void;
}) {
  if (props.starts.length === 0) return null;
  return (
    <div className="mt-0.5 flex basis-full flex-wrap items-center gap-1.5">
      <span className="mr-1.5 ml-1 text-[13px] text-ink-muted">{props.label}</span>
      {props.starts.map((startAt) => (
        <button
          key={startAt}
          type="button"
          aria-pressed={startAt === props.chosen}
          onClick={() => props.onPick(startAt)}
          className="airdust-press h-8 cursor-pointer rounded-[10px] px-[11px] text-[13px] font-semibold text-ink tabular-nums shadow-[inset_0_0_0_1px_var(--hairline-strong)] hover:bg-soft aria-pressed:bg-[color-mix(in_oklab,var(--ok)_13%,transparent)] aria-pressed:shadow-none"
        >
          {toDateKey(startAt, props.useUtc) === props.dateKey
            ? formatClock(startAt, props.useUtc)
            : nameMoment(startAt, props.todayKey, props.useUtc)}
        </button>
      ))}
    </div>
  );
}
