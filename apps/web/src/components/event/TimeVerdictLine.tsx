import { toDateKey } from "../../lib/calendarDates.ts";
import { formatMinute, toMinute } from "../../lib/event/formTimes.ts";
import { sayNames, type TimeVerdict } from "../../lib/event/verdict.ts";
import type { CalendarEventItem } from "../../lib/workspaceTypes.ts";
import { ClashLine } from "../ui/clash-line.tsx";

const BUSY_COLOR = "var(--flag)";

function describeFree(verdict: TimeVerdict, guests: number, isAllDay: boolean) {
  const { unknownNames } = verdict;
  if (isAllDay) return { label: "All day" };
  if (guests === 0) return { label: "You’re free" };
  if (unknownNames.length === 0) return { label: "Everyone is free" };
  const label = unknownNames.length === guests ? "You’re free," : "The others are free,";
  return { label, name: `${sayNames(unknownNames)}’s times not known` };
}

/** Under the day: whether the time suits everyone, and the nearest one that does. */
export function TimeVerdictLine(props: {
  readonly verdict: TimeVerdict;
  readonly guests: number;
  readonly isAllDay: boolean;
  readonly useUtc: boolean;
  readonly colorOf: (event: CalendarEventItem) => string;
  /** Left out where the free times are offered somewhere else. */
  readonly onUse?: ((startAt: number) => void) | undefined;
}) {
  const { verdict, useUtc, onUse } = props;
  const { kind, clash, busyNames, freeStart } = verdict;
  const toClock = (ms: number) => formatMinute(toMinute(ms, toDateKey(ms, useUtc), useUtc));
  const wayOut =
    freeStart === undefined || onUse === undefined
      ? undefined
      : { label: `Use ${toClock(freeStart)}`, onClick: () => onUse(freeStart) };
  if (kind === "own" && clash !== undefined) {
    return (
      <ClashLine
        size="sm"
        color={props.colorOf(clash)}
        name={clash.title}
        detail={`until ${toClock(clash.endAt)}`}
        wayOut={wayOut}
      />
    );
  }
  if (kind === "others") {
    const label = `${sayNames(busyNames)} ${busyNames.length === 1 ? "is" : "are"} busy`;
    return <ClashLine size="sm" color={BUSY_COLOR} label={label} wayOut={wayOut} />;
  }
  return <ClashLine size="sm" {...describeFree(verdict, props.guests, props.isAllDay)} />;
}
