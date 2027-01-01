import { Tooltip, TooltipContent, TooltipTrigger } from "@ui-sdk/react/tooltip";

import type { ChatPersonView } from "@airdust/contracts";

import type { Clock } from "../../../ui/behaviour/useClock.ts";
import { describePersonDay, type PersonDay } from "./personDay.ts";

const toPercent = (part: number) => `${String(part * 100)}%`;

/**
 * A part of the day that is taken. Pointing at it or going there with the keyboard lists what is in
 * it.
 */
function TakenPart(props: { readonly part: PersonDay["taken"][number] }) {
  const { from, until, events } = props.part;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            aria-label={events.map(({ times, title }) => `${times}, ${title}`).join("; ")}
            className="absolute inset-y-0 cursor-default rounded-[7px] bg-ink/22 transition-colors hover:bg-ink/32 focus-visible:bg-ink/32 focus-visible:-outline-offset-2"
            style={{ left: toPercent(from), width: toPercent(until - from) }}
          />
        }
      />
      <TooltipContent
        side="bottom"
        sideOffset={6}
        className="airdust-popover-enter airdust-raised z-50 flex max-w-[280px] flex-col gap-2 rounded-[10px] px-3 py-2.5 text-[13px] leading-[18px]"
      >
        {events.map(({ times, title }) => (
          <span key={`${times} ${title}`} className="flex flex-col">
            <span className="font-semibold wrap-anywhere text-ink">{title}</span>
            <span className="text-ink-secondary tabular-nums">{times}</span>
          </span>
        ))}
      </TooltipContent>
    </Tooltip>
  );
}

/** The day of someone: when they are busy, where it is now, and when they are free. */
export function PersonDayBar(props: {
  readonly busy: NonNullable<ChatPersonView["busyToday"]>;
  readonly clock: Clock;
}) {
  const { taken, now, labels, summary, spoken } = describePersonDay(props.busy, props.clock);
  return (
    <div className="flex flex-col gap-1.5">
      <div
        role="group"
        aria-label={spoken}
        className="relative h-[30px] overflow-hidden rounded-[9px] bg-soft"
      >
        {taken.map((part) => (
          <TakenPart key={part.from} part={part} />
        ))}
        {now !== undefined && (
          <span
            className="pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2 bg-danger"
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
