import { useState } from "react";

import { getNowMarker } from "../lib/calendarDates.ts";
import { toTimestamp } from "../lib/calendarEventTimes.ts";
import { readStoredText, storeText } from "../lib/storedPreference.ts";
import type { AccountSummary, CalendarEventMutationInput } from "../lib/workspaceTypes.ts";
import { AllowCalendarChanges } from "./AllowCalendarChanges.tsx";
import { CalendarEventEditor } from "./CalendarEventEditor.tsx";
import { OverlayShell } from "./ui/overlay-shell.tsx";

const LAST_CALENDAR_KEY = "airdust.calendar.lastUsed";
const HOUR_MS = 3_600_000;
const FIRST_HOUR = 9;
const LAST_HOUR = 23;

interface CalendarNewEventProps {
  readonly nowMs: number;
  readonly useUtc: boolean;
  readonly dateKey: string;
  readonly todayDateKey: string;
  readonly calendars: ReadonlyArray<AccountSummary>;
  readonly canWrite: boolean;
  readonly onAllowWriteback: () => Promise<boolean>;
  readonly onSave: (input: CalendarEventMutationInput) => Promise<boolean>;
  readonly onCreated: (created: CalendarEventMutationInput) => void;
  readonly onClose: () => void;
}

function suggestStart(props: CalendarNewEventProps): number {
  const nextHour = Math.min(
    LAST_HOUR,
    Math.floor(getNowMarker(props.nowMs, props.useUtc).hour) + 1,
  );
  const hour = props.dateKey === props.todayDateKey ? nextHour : FIRST_HOUR;
  const time = `${String(hour).padStart(2, "0")}:00`;
  return toTimestamp(props.dateKey, time, { useUtc: props.useUtc });
}

/** Creates an event on the selected day, in the calendar that was used last. */
export function CalendarNewEvent(props: CalendarNewEventProps) {
  const [target] = useState(() => {
    const startAt = suggestStart(props);
    const lastUsed = readStoredText(LAST_CALENDAR_KEY);
    const calendar =
      props.calendars.find((candidate) => candidate.id === lastUsed) ?? props.calendars[0];
    return {
      kind: "new" as const,
      startAt,
      endAt: startAt + HOUR_MS,
      isAllDay: false,
      accountId: calendar?.id ?? "",
    };
  });

  if (!props.canWrite) {
    return (
      <OverlayShell onClose={props.onClose} title="New event" widthClass="w-[440px]">
        <div className="flex flex-col items-start gap-3 p-5 text-[13px] leading-5 text-ink-secondary">
          <h2 className="text-[16px] font-semibold text-ink">New event</h2>
          <AllowCalendarChanges onAllow={props.onAllowWriteback} onCancel={props.onClose} />
        </div>
      </OverlayShell>
    );
  }
  return (
    <CalendarEventEditor
      target={{ ...target, calendars: props.calendars }}
      useUtc={props.useUtc}
      onSave={props.onSave}
      onCancel={props.onClose}
      onSaved={(created) => {
        if (created.accountId !== undefined) storeText(LAST_CALENDAR_KEY, created.accountId);
        props.onCreated(created);
      }}
    />
  );
}
