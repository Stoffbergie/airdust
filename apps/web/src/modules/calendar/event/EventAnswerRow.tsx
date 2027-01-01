import type { MeetingAnswer } from "@airdust/contracts";

import { SoftChoice } from "../../../ui/controls/soft-choice.tsx";
import { FieldRow } from "../../../ui/field-row.tsx";
import { Icon } from "../../../ui/icons/icon.tsx";
import type { CalendarEventItem, RsvpStatus } from "../../../workspace/workspaceTypes.ts";

const ANSWERS: ReadonlyArray<readonly [MeetingAnswer, string]> = [
  ["accepted", "I’m going"],
  ["maybe", "Maybe"],
  ["declined", "Can’t"],
];

const GIVEN_ANSWERS: Record<RsvpStatus, string> = {
  pending: "No answer yet",
  accepted: "You’re going",
  maybe: "Maybe",
  declined: "You can’t",
  proposed: "Asked for another time",
};

const UNKNOWN_ANSWER = "Your answer is not known";

/** The answer of the reader. Without `onAnswer` it can only be given in Calendar. */
export function EventAnswerRow(props: {
  readonly event: CalendarEventItem;
  /** What was chosen but did not arrive yet. */
  readonly chosen?: MeetingAnswer | undefined;
  readonly isForSeries: boolean;
  readonly isUnknown: boolean;
  readonly disabled?: boolean | undefined;
  readonly onAnswer?: ((answer: MeetingAnswer) => void) | undefined;
  readonly onAnswerInCalendar?: (() => void) | undefined;
}) {
  const { event, isUnknown, disabled = false, onAnswer, onAnswerInCalendar } = props;
  const chosen = props.chosen ?? (isUnknown ? undefined : event.rsvpStatus);
  const givenAnswer = isUnknown ? UNKNOWN_ANSWER : GIVEN_ANSWERS[event.rsvpStatus];
  return (
    <FieldRow icon={<Icon name="check-circle" size="large" />}>
      {onAnswer === undefined ? (
        <span className="px-1 text-[14px] text-ink">{givenAnswer}</span>
      ) : (
        ANSWERS.map(([answer, label]) => (
          <SoftChoice
            key={answer}
            isOn={chosen === answer}
            disabled={disabled}
            onClick={() => {
              if (chosen !== answer) onAnswer(answer);
            }}
          >
            {label}
          </SoftChoice>
        ))
      )}
      {onAnswerInCalendar !== undefined && (
        <SoftChoice disabled={disabled} onClick={onAnswerInCalendar}>
          Answer in Calendar
        </SoftChoice>
      )}
      {onAnswer !== undefined && isUnknown && props.chosen === undefined && (
        <span className="basis-full px-1 text-[13px] text-ink-muted">{UNKNOWN_ANSWER}</span>
      )}
      {props.isForSeries && (
        <span className="basis-full px-1 text-[13px] text-ink-muted">Counts for every date</span>
      )}
    </FieldRow>
  );
}
