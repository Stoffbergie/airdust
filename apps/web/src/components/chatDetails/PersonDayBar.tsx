import type { ChatPersonView } from "@airdust/contracts";

import { describePersonDay } from "../../lib/personDay.ts";
import type { Clock } from "../../lib/useClock.ts";

const toPercent = (part: number) => `${String(part * 100)}%`;

/** The day of someone: when they are busy, where it is now, and when they are free. */
export function PersonDayBar(props: {
  readonly busy: NonNullable<ChatPersonView["busyToday"]>;
  readonly clock: Clock;
}) {
  const { taken, now, labels, summary, spoken } = describePersonDay(props.busy, props.clock);
  return (
    <div className="flex flex-col gap-1.5">
      <div
        role="img"
        aria-label={spoken}
        className="relative h-[30px] overflow-hidden rounded-[9px] bg-soft"
      >
        {taken.map(({ from, until }) => (
          <span
            key={from}
            className="absolute inset-y-0 rounded-[7px] bg-ink/22"
            style={{ left: toPercent(from), width: toPercent(until - from) }}
          />
        ))}
        {now !== undefined && (
          <span
            className="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-danger"
            style={{ left: toPercent(now) }}
          />
        )}
      </div>
      <div
        aria-hidden="true"
        className="relative h-4 text-[12.5px] leading-4 text-ink-muted tabular-nums"
      >
        {labels.map(({ text, at }) => (
          <span
            key={text}
            className="absolute"
            style={{ left: toPercent(at), transform: `translateX(-${toPercent(at)})` }}
          >
            {text}
          </span>
        ))}
      </div>
      <p className="mt-1.5 text-[14px] leading-5 text-ink-secondary">{summary}</p>
    </div>
  );
}
