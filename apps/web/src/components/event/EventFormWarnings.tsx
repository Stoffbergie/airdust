import { findDayOff } from "../../lib/event/dayOff.ts";
import type { EventForm } from "../../lib/event/eventForm.ts";
import type { EventFormView } from "../../lib/event/useEventForm.ts";
import { ClashLine } from "../ui/clash-line.tsx";

const WARN_COLOR = "var(--flag)";

/** What to know before the event is saved, or what keeps it from that, with a way out. */
export function EventFormWarnings(props: {
  readonly isNew: boolean;
  readonly view: EventFormView;
  readonly onChange: (next: Partial<EventForm>) => void;
}) {
  const { isNew, view, onChange } = props;
  const dayOff = view.form.times.isAllDay ? undefined : findDayOff(view.ownEvents, view.startKey);
  return (
    <>
      {dayOff !== undefined && (
        <div className="ml-[34px] shrink-0">
          <ClashLine
            size="sm"
            color={WARN_COLOR}
            label="You’re off that day:"
            name={dayOff.title}
          />
        </div>
      )}
      {view.missingChoice === "calendar" && (
        <div className="ml-[34px] shrink-0">
          <ClashLine size="sm" color={WARN_COLOR} label="Choose the calendar to invite from" />
        </div>
      )}
      {view.isRepeatingMeeting && (
        <div className="ml-[34px] shrink-0">
          <ClashLine
            size="sm"
            color={WARN_COLOR}
            label="Airdust can’t invite people to a repeating event yet"
            wayOut={{ label: "Once", onClick: () => onChange({ repeats: undefined }) }}
          />
        </div>
      )}
      {view.isPastMeeting && (
        <div className="ml-[34px] shrink-0">
          <ClashLine
            size="sm"
            color={WARN_COLOR}
            label="Invitations can’t be sent for a time that has passed"
          />
        </div>
      )}
      {view.needsSend && (
        <div className="ml-[34px] shrink-0">
          <ClashLine size="sm" color={WARN_COLOR} label="Sending is off, so invites can’t go out" />
        </div>
      )}
      {view.unbookableRoom !== undefined && (
        <div className="ml-[34px] shrink-0">
          <ClashLine
            size="sm"
            color={WARN_COLOR}
            label="This calendar can’t book"
            name={view.unbookableRoom.name}
            wayOut={{ label: "Remove", onClick: () => onChange({ place: undefined }) }}
          />
        </div>
      )}
      {view.setupFailed && (
        <div className="ml-[34px] shrink-0">
          <ClashLine
            size="sm"
            color={WARN_COLOR}
            label={isNew ? "Could not load calendar setup" : "Could not load this event"}
            wayOut={{ label: "Try again", onClick: view.retrySetup }}
          />
        </div>
      )}
    </>
  );
}
