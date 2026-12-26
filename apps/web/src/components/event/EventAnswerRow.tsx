import { CircleCheck } from "lucide-react";

import type { MeetingAnswer } from "@airdust/contracts";

import type { CalendarEventItem, RsvpStatus } from "../../lib/workspaceTypes.ts";
import { FieldRow } from "../ui/field-row.tsx";
import { SoftChoice } from "../ui/soft-choice.tsx";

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

/** An answer given in another app is not always passed on by Apple Calendar. */
function describeGivenAnswer(event: CalendarEventItem): string {
  const me = event.attendees.find(({ role }) => role === "You");
  const isUnknown = event.rsvpStatus === "accepted" && me?.responseStatus !== "accepted";
  return isUnknown ? "Your answer is not known" : GIVEN_ANSWERS[event.rsvpStatus];
}

/**
 * The answer of the reader. Without `onAnswer` it can only be given in Calendar, because macOS lets
 * no other app answer an invite.
 */
export function EventAnswerRow(props: {
  readonly event: CalendarEventItem;
  /** What was chosen but did not arrive yet. */
  readonly chosen?: MeetingAnswer | undefined;
  readonly isForSeries: boolean;
  readonly disabled?: boolean | undefined;
  readonly onAnswer?: ((answer: MeetingAnswer) => void) | undefined;
  readonly onAnswerInCalendar?: (() => void) | undefined;
}) {
  const { event, disabled = false, onAnswer, onAnswerInCalendar } = props;
  const chosen = props.chosen ?? event.rsvpStatus;
  return (
    <FieldRow icon={<CircleCheck size={18} strokeWidth={1.6} />}>
      {onAnswer === undefined ? (
        <span className="px-1 text-[14px] text-ink">{describeGivenAnswer(event)}</span>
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
      {props.isForSeries && (
        <span className="basis-full px-1 text-[13px] text-ink-muted">Counts for every date</span>
      )}
    </FieldRow>
  );
}
