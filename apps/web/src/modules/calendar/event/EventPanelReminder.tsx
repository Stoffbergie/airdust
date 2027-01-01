import { useState } from "react";

import type { MeetingView } from "@airdust/contracts";

import { SoftChoice } from "../../../ui/controls/soft-choice.tsx";
import { FieldRow } from "../../../ui/field-row.tsx";
import { Icon } from "../../../ui/icons/icon.tsx";
import type { CalendarEventItem } from "../../../workspace/workspaceTypes.ts";
import { describeReminder, describeReminderBriefly, listReminders } from "./reminders.ts";

interface PickedReminder {
  readonly eventId: string;
  readonly before: number | null;
  readonly beforeMeeting: MeetingView | undefined;
  readonly minutes: number | null;
}

const isMeetingSendActive = (meeting: MeetingView | undefined) => {
  const state = meeting?.lastSend?.state;
  return state === "waiting" || state === "sending";
};

function isPickedStale(
  picked: PickedReminder | undefined,
  event: CalendarEventItem,
  isMeeting: boolean,
  meeting: MeetingView | undefined,
): boolean {
  if (picked === undefined) return false;
  if (picked.eventId !== event.id) return true;
  if (picked.before !== (event.reminderMinutes ?? null)) return true;
  return isMeeting && picked.beforeMeeting !== meeting && !isMeetingSendActive(meeting);
}

function useReminderSelection(
  event: CalendarEventItem,
  isMeeting: boolean,
  meeting: MeetingView | undefined,
  onChange: (minutes: number | null) => Promise<boolean>,
) {
  const [picked, setPicked] = useState<PickedReminder>();
  const [awaitingSend, setAwaitingSend] = useState<{
    readonly eventId: string;
    readonly oldMeeting: MeetingView | undefined;
  }>();
  const isWaiting =
    awaitingSend !== undefined &&
    awaitingSend.eventId === event.id &&
    awaitingSend.oldMeeting === meeting;
  if (awaitingSend !== undefined && !isWaiting) setAwaitingSend(undefined);
  if (isPickedStale(picked, event, isMeeting, meeting)) setPicked(undefined);
  const current = event.reminderMinutes ?? null;
  const chosen =
    picked?.eventId === event.id && picked.before === current ? picked.minutes : current;
  const pick = async (minutes: number | null) => {
    setPicked({ eventId: event.id, before: current, beforeMeeting: meeting, minutes });
    const ok = await onChange(minutes);
    if (!ok) {
      setPicked(undefined);
      return;
    }
    if (isMeeting) setAwaitingSend({ eventId: event.id, oldMeeting: meeting });
  };
  return { chosen, isWaitingReload: isMeeting && isWaiting, pick };
}

/** The reminders in the open. The chosen one shows at once, until the event is read again. */
export function EventPanelReminder(props: {
  readonly event: CalendarEventItem;
  readonly canChange: boolean;
  readonly isMeeting?: boolean | undefined;
  readonly meeting?: MeetingView | undefined;
  readonly disabled?: boolean | undefined;
  readonly onChange: (minutes: number | null) => Promise<boolean>;
}) {
  const { event, canChange, isMeeting = false, meeting, disabled = false, onChange } = props;
  const { isAllDay } = event;
  const { chosen, isWaitingReload, pick } = useReminderSelection(
    event,
    isMeeting,
    meeting,
    onChange,
  );
  const isDisabled = disabled || isWaitingReload;
  if (!canChange && chosen === null) return null;

  return (
    <FieldRow icon={<Icon name="bell" size="large" />}>
      {canChange ? (
        listReminders(chosen, isAllDay).map((minutes) => (
          <SoftChoice
            key={String(minutes)}
            isOn={minutes === chosen}
            disabled={isDisabled}
            aria-label={describeReminder(minutes, isAllDay)}
            onClick={() => {
              if (!isDisabled && minutes !== chosen) void pick(minutes);
            }}
          >
            {describeReminderBriefly(minutes, isAllDay)}
          </SoftChoice>
        ))
      ) : (
        <span className="px-1 text-[14px] text-ink">{describeReminder(chosen, isAllDay)}</span>
      )}
    </FieldRow>
  );
}
