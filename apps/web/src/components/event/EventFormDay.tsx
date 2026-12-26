import { findEventColor, resolveAccountCalendarColor } from "../../lib/calendarColors.ts";
import { addDays } from "../../lib/calendarDates.ts";
import type { MinuteSpan } from "../../lib/event/dayPanel.ts";
import type { EventFormTarget } from "../../lib/event/eventForm.ts";
import { changeForm, moveForm } from "../../lib/event/formState.ts";
import { atMinute, moveStartTo, moveToDay, nameDay, toMinute } from "../../lib/event/formTimes.ts";
import { cleanTitle } from "../../lib/event/titleReading.ts";
import type { EventFormContext, EventFormView } from "../../lib/event/useEventForm.ts";
import type { CalendarEventItem } from "../../lib/workspaceTypes.ts";
import { type DayLane, EventDayPanel } from "./EventDayPanel.tsx";
import { TimeVerdictLine } from "./TimeVerdictLine.tsx";

const DAY_MINUTES = 24 * 60;

/** The part of a stretch of time that is on this day, in minutes since midnight. */
function toSpan(
  times: { readonly startAt: number; readonly endAt: number },
  dateKey: string,
  useUtc: boolean,
): MinuteSpan {
  return {
    from: Math.max(0, toMinute(times.startAt, dateKey, useUtc)),
    to: Math.min(DAY_MINUTES, toMinute(times.endAt, dateKey, useUtc)),
  };
}

function listLanes(view: EventFormView, useUtc: boolean): ReadonlyArray<DayLane> {
  const { times } = view.state.form;
  return view.watched.map((person) => {
    const answer = view.known.get(person.email.toLowerCase());
    const busy = answer?.busy ?? [];
    return {
      person,
      isKnown: answer?.isKnown ?? false,
      isBusy: busy.some((span) => span.startAt < times.endAt && span.endAt > times.startAt),
      busy: busy
        .map((span) => toSpan(span, view.startKey, useUtc))
        .filter((span) => span.to > span.from),
    };
  });
}

/** The live day beside the form, in which the event can be dragged. */
export function EventFormDay(props: {
  readonly target: EventFormTarget;
  readonly view: EventFormView;
  readonly context: EventFormContext;
}) {
  const { view, context } = props;
  const { form, state, setState, startKey, verdict } = view;
  const { accounts, useUtc } = context;
  const { read } = state;
  const { times } = form;
  const span = toSpan(times, startKey, useUtc);
  const title = read === undefined ? form.title.trim() : cleanTitle(form.title, read.time);
  const calendar = accounts.find(({ id }) => id === form.accountId);
  const { hiddenAccountIds } = context.visibility;
  const colorOf = (event: CalendarEventItem) =>
    findEventColor(event, { accounts, hiddenAccountIds });

  const move = (next: MinuteSpan, isResize: boolean) => {
    const startAt = atMinute(startKey, next.from, useUtc);
    const endAt = atMinute(startKey, next.to, useUtc);
    const moved = isResize ? { ...times, endAt } : moveStartTo(times, startAt);
    setState((current) => moveForm(current, moved, useUtc));
  };

  const visibleIds = new Set(view.events.map(({ id }) => id));
  const shownVerdict =
    verdict?.kind === "own" && verdict.clash !== undefined && !visibleIds.has(verdict.clash.id)
      ? { ...verdict, clash: { ...verdict.clash, title: "Busy on a hidden calendar" } }
      : verdict;

  return (
    <EventDayPanel
      dayName={nameDay(startKey, view.todayKey, "long")}
      dateKey={startKey}
      events={view.events}
      lanes={listLanes(view, useUtc)}
      block={{
        title: title || (props.target.kind === "new" ? "New event" : "Event"),
        color: resolveAccountCalendarColor(calendar, form.accountId),
        span,
        endMinute: toMinute(times.endAt, startKey, useUtc),
        isAllDay: times.isAllDay,
      }}
      colorOf={colorOf}
      onStep={(days) =>
        setState((current) =>
          moveForm(current, moveToDay(times, addDays(startKey, days), useUtc), useUtc),
        )
      }
      onMove={move}
      footer={
        shownVerdict !== undefined && (
          <TimeVerdictLine
            verdict={shownVerdict}
            guests={view.watched.length}
            isAllDay={times.isAllDay}
            useUtc={useUtc}
            colorOf={colorOf}
            onUse={(startAt) =>
              setState((current) => changeForm(current, { times: moveStartTo(times, startAt) }))
            }
          />
        )
      }
    />
  );
}
