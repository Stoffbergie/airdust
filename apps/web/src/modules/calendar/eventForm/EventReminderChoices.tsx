import { SoftChoices } from "../../../ui/controls/soft-choices.tsx";
import { FieldRow } from "../../../ui/field-row.tsx";
import { Icon } from "../../../ui/icons/icon.tsx";
import { describeReminderBriefly, listReminders } from "../event/reminders.ts";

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
    <FieldRow icon={<Icon name="bell" size="large" />}>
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
