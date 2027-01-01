import { type ReactNode, useEffect, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";

import { ActionButton } from "../../../ui/controls/action-button.tsx";
import type { CalendarEventItem } from "../../../workspace/workspaceTypes.ts";
import { type EventForm, listInvited, listRooms } from "../eventForm/eventForm.ts";
import { EventPeekFields } from "../eventForm/EventPeekFields.tsx";
import { type EventFormContext, useEventForm } from "../eventForm/useEventForm.ts";
import { useSaveAsChanged } from "../eventForm/useSaveAsChanged.ts";

interface AddedEventProps {
  readonly eventId: string;
  readonly context: EventFormContext;
  readonly canWrite: boolean;
  readonly unsaved: Partial<EventForm> | undefined;
  readonly failure: ReactNode;
  readonly onChange: (change: Partial<EventForm>) => void;
  readonly onDelete: () => void;
  readonly onOpenInCalendar: () => void;
}

/** Whether a change concerns nobody else and no other date, so that it can be made here. */
function isOwnPlan(event: CalendarEventItem): boolean {
  const hasOthers = listInvited(event).length > 0 || listRooms(event).length > 0;
  return event.canEdit && !event.isRecurring && !hasOthers;
}

function LoadedEvent(props: AddedEventProps & { readonly event: CalendarEventItem }) {
  const { event, context } = props;
  const [target] = useState(() => ({ kind: "existing", event, filled: props.unsaved }) as const);
  const view = useEventForm(target, context);
  const { drop } = useSaveAsChanged(view, props.onChange);
  const canChange = props.canWrite && isOwnPlan(event);
  return (
    <EventPeekFields
      view={view}
      context={context}
      isNew={false}
      isDisabled={!canChange}
      buttons={
        <>
          {canChange && (
            <ActionButton
              tone="ghost"
              onClick={() => {
                drop();
                props.onDelete();
              }}
            >
              Delete
            </ActionButton>
          )}
          <ActionButton tone="soft" onClick={props.onOpenInCalendar}>
            Open in calendar
          </ActionButton>
        </>
      }
    >
      {props.failure}
    </EventPeekFields>
  );
}

/** The event that was made from a message. What is changed here is saved right away. */
export function AddedEventPeek(props: AddedEventProps) {
  const { eventId } = props;
  const [event, setEvent] = useState<CalendarEventItem | null>();
  useEffect(() => {
    let isCurrent = true;
    void callDaemonRpc<CalendarEventItem | null>("calendar.getEvent", { eventId })
      .catch(() => null)
      .then((found) => {
        if (isCurrent) setEvent((current) => current ?? found);
      });
    return () => {
      isCurrent = false;
    };
  }, [eventId]);
  if (event === undefined) return <div className="h-[260px]" />;
  if (event === null) {
    return <p className="text-[14px] text-ink-secondary">This event could not be shown.</p>;
  }
  return <LoadedEvent {...props} event={event} />;
}
