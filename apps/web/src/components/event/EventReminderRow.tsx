import { Bell, Repeat } from "lucide-react";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";

import type { NewCalendarRepeat } from "@airdust/contracts";

import {
  describeReminder,
  describeRepeat,
  listReminders,
  NEW_REPEATS,
} from "../../lib/event/reminders.ts";
import { FieldRow } from "../ui/field-row.tsx";
import { SoftChoice } from "../ui/soft-choice.tsx";

type ChoiceGroup = "reminder" | "repeat";

/** When the reminder comes and how often the event does. Each opens its choices in the row. */
export function EventReminderRow(props: {
  readonly reminderMinutes: number | null;
  readonly isAllDay: boolean;
  readonly startKey: string;
  readonly repeats: NewCalendarRepeat | undefined;
  /** Left out for an event that exists, where only one date is changed. */
  readonly onChangeRepeats?: ((repeats: NewCalendarRepeat | undefined) => void) | undefined;
  readonly note?: string | undefined;
  readonly onChangeReminder: (minutes: number | null) => void;
}) {
  const { reminderMinutes, isAllDay, startKey, repeats, onChangeRepeats } = props;
  const [choosing, setChoosing] = useState<ChoiceGroup>();
  const rowRef = useRef<HTMLDivElement>(null);
  const reminderRef = useRef<HTMLButtonElement>(null);
  const repeatRef = useRef<HTMLButtonElement>(null);
  const restoreRef = useRef<ChoiceGroup>(undefined);

  useEffect(() => {
    if (choosing !== undefined) {
      const target =
        rowRef.current?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]') ??
        rowRef.current?.querySelector<HTMLButtonElement>("button");
      target?.focus();
      return;
    }
    const trigger = restoreRef.current;
    restoreRef.current = undefined;
    if (trigger === "reminder") reminderRef.current?.focus();
    if (trigger === "repeat") repeatRef.current?.focus();
  }, [choosing]);

  const close = (shouldRestore: boolean) => {
    restoreRef.current = shouldRestore ? choosing : undefined;
    setChoosing(undefined);
  };
  const closeOnEscape = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || choosing === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    close(true);
  };

  return (
    <FieldRow icon={<Bell size={18} strokeWidth={1.6} />}>
      <div
        ref={rowRef}
        className="contents"
        onKeyDown={closeOnEscape}
        onBlur={({ currentTarget, relatedTarget }) => {
          if (relatedTarget !== null && !currentTarget.contains(relatedTarget)) close(false);
        }}
      >
        {choosing === undefined && (
          <>
            <SoftChoice ref={reminderRef} isOn onClick={() => setChoosing("reminder")}>
              {describeReminder(reminderMinutes, isAllDay)}
            </SoftChoice>
            {onChangeRepeats !== undefined && (
              <SoftChoice
                ref={repeatRef}
                isOn={repeats !== undefined}
                onClick={() => setChoosing("repeat")}
              >
                <Repeat size={15} strokeWidth={2} aria-hidden="true" />
                {describeRepeat(repeats, startKey)}
              </SoftChoice>
            )}
            {props.note !== undefined && (
              <span className="px-2 text-[13.5px] text-ink-muted">{props.note}</span>
            )}
          </>
        )}
        {choosing === "reminder" &&
          listReminders(reminderMinutes, isAllDay).map((minutes) => (
            <SoftChoice
              key={String(minutes)}
              isOn={minutes === reminderMinutes}
              onClick={() => {
                props.onChangeReminder(minutes);
                close(true);
              }}
            >
              {describeReminder(minutes, isAllDay)}
            </SoftChoice>
          ))}
        {choosing === "repeat" &&
          NEW_REPEATS.map((option) => (
            <SoftChoice
              key={option ?? "once"}
              isOn={option === repeats}
              onClick={() => {
                onChangeRepeats?.(option);
                close(true);
              }}
            >
              {describeRepeat(option, startKey)}
            </SoftChoice>
          ))}
      </div>
    </FieldRow>
  );
}
