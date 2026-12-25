import type { CalendarEventItem, RsvpStatus } from "../lib/workspaceTypes.ts";
import { ActionButton } from "./ui/action-button.tsx";

const ANSWER_LABELS: Record<RsvpStatus, string> = {
  pending: "You have not answered",
  accepted: "You accepted",
  maybe: "You answered maybe",
  declined: "You declined",
  proposed: "You proposed another time",
};

/**
 * Shows your answer to an invite. macOS lets no other app answer one, so changing it opens the
 * event in Calendar.app.
 */
export function CalendarInviteAnswer(props: {
  readonly event: CalendarEventItem;
  readonly onAnswerInCalendar: (eventId: string) => Promise<void>;
}) {
  const { event } = props;
  const me = event.attendees.find((attendee) => attendee.role === "You");
  if (event.isCancelled || me === undefined || (event.canEdit && event.rsvpStatus !== "pending"))
    return null;
  const isAnswerUnknown = event.rsvpStatus === "accepted" && me.responseStatus !== "accepted";
  return (
    <div className="mt-4 flex items-center justify-between gap-2 border-t border-hairline pt-3 text-[13px] text-ink-secondary">
      <span>
        {isAnswerUnknown ? "Calendar does not show your answer" : ANSWER_LABELS[event.rsvpStatus]}
      </span>
      {!event.past && (
        <ActionButton
          tone="secondary"
          size="sm"
          onClick={() => void props.onAnswerInCalendar(event.id)}
        >
          Answer in Calendar
        </ActionButton>
      )}
    </div>
  );
}
