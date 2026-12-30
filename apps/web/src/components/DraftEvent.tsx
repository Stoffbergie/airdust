import { CalendarDays, Clock, MapPin } from "lucide-react";

import type { DraftEventView } from "@airdust/contracts";

import { toDateKey } from "../lib/calendarDates.ts";
import { describeWhen } from "../lib/event/panelText.ts";
import { useClock } from "../lib/useClock.ts";
import { FieldRow } from "./ui/field-row.tsx";
import { SourceBrandIcon } from "./ui/source-brand-icon.tsx";

/** When and where the event of a draft is, and which calendar it would be added to. */
export function DraftEvent(props: {
  readonly event: DraftEventView;
  readonly fixedNowMs: number | undefined;
}) {
  const { event } = props;
  const { nowMs, useUtc } = useClock(props.fixedNowMs);
  return (
    <div className="flex flex-col gap-1 px-6 pt-5 pb-5 text-[14px] leading-6 text-ink">
      <FieldRow icon={<Clock size={18} strokeWidth={1.6} />}>
        <span className="px-1 tabular-nums">
          {describeWhen(event, toDateKey(nowMs, useUtc), useUtc)}
        </span>
      </FieldRow>
      {event.withCall && (
        <FieldRow icon={<SourceBrandIcon kind="teams" size={18} />}>
          <span className="px-1">Gets a Teams call</span>
        </FieldRow>
      )}
      {event.locationName !== "" && (
        <FieldRow icon={<MapPin size={18} strokeWidth={1.6} />}>
          <span className="px-1 [overflow-wrap:anywhere]">{event.locationName}</span>
        </FieldRow>
      )}
      <FieldRow icon={<CalendarDays size={18} strokeWidth={1.6} />}>
        <span className="px-1">{event.calendarName}</span>
      </FieldRow>
    </div>
  );
}
