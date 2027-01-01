import { FieldRow } from "../../../ui/field-row.tsx";
import { Icon } from "../../../ui/icons/icon.tsx";
import type { CalendarEventItem } from "../../../workspace/workspaceTypes.ts";
import { EventWhenRow } from "../eventForm/EventWhenRow.tsx";
import { MINUTE_MS, moveStartTo } from "../times/formTimes.ts";
import { isFree } from "../times/freeTimes.ts";
import { GoodTimes } from "../times/GoodTimes.tsx";
import { describeWhen } from "./panelText.ts";
import type { EventPanelView } from "./useEventPanel.ts";

const QUARTER_MS = 15 * MINUTE_MS;

/** When the event is. Its time can be picked where it can be saved, or asked for. */
export function EventPanelWhen(props: {
  readonly event: CalendarEventItem;
  readonly view: EventPanelView;
  readonly useUtc: boolean;
}) {
  const { event, view, useUtc } = props;
  const { form, avoid, todayKey } = view;
  if (!view.canMove) {
    return (
      <FieldRow icon={<Icon name="clock" size="large" />}>
        <span
          className={`px-1 text-[14px] tabular-nums ${event.isCancelled ? "text-ink-muted line-through" : "text-ink"}`}
        >
          {describeWhen(event.isCancelled ? event : form.times, todayKey, useUtc)}
        </span>
      </FieldRow>
    );
  }
  return (
    <EventWhenRow
      times={form.times}
      todayKey={todayKey}
      useUtc={useUtc}
      busyDays={view.busyDays}
      isTaken={(startAt) => !isFree({ startAt, endAt: startAt + QUARTER_MS }, avoid)}
      onShowMonth={view.setMonthKey}
      onChange={(times) => view.change({ times })}
    >
      <GoodTimes
        label="You’re free at"
        starts={view.freeStarts}
        chosen={form.times.startAt}
        todayKey={todayKey}
        dateKey={view.startKey}
        useUtc={useUtc}
        onPick={(startAt) => view.change({ times: moveStartTo(form.times, startAt) })}
      />
    </EventWhenRow>
  );
}
