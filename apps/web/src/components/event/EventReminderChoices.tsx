import { Bell } from "lucide-react";

import { describeReminderBriefly, listReminders } from "../../lib/event/reminders.ts";
import { FieldRow } from "../ui/field-row.tsx";
import { SoftChoices } from "../ui/soft-choices.tsx";

const NO_REMINDER = "none";

/** When the reminder comes, with every choice in the open. */
export function EventReminderChoices(props: {
  readonly reminderMinutes: number | null;
  readonly isAllDay: boolean;
  readonly isDisabled: boolean;
  readonly onChange: (minutes: number | null) => void;
}) {
  const { reminderMinutes, isAllDay } = props;
  return (
    <FieldRow icon={<Bell size={18} strokeWidth={1.6} />}>
      <SoftChoices
        label="Reminder"
        isDisabled={props.isDisabled}
        value={String(reminderMinutes ?? NO_REMINDER)}
        options={listReminders(reminderMinutes, isAllDay).map((minutes) => ({
          id: String(minutes ?? NO_REMINDER),
          name: describeReminderBriefly(minutes, isAllDay),
        }))}
        onChange={(id) => props.onChange(id === NO_REMINDER ? null : Number(id))}
      />
    </FieldRow>
  );
}
