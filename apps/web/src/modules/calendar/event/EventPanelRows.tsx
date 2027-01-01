import type { CalendarAttachedItem, MeetingAnswer } from "@airdust/contracts";
import { findVideoCallUrl } from "@airdust/shared/calendar/calendarLinks";
import { isAnswerUnknown } from "@airdust/shared/calendar/ownAnswer";

import type { CalendarEventItem } from "../../../workspace/workspaceTypes.ts";
import { openCallLobby } from "../../calls/lobby/callLobby.ts";
import { EventCalendarRow } from "../eventForm/EventCalendarRow.tsx";
import { listGuests } from "../eventForm/eventGuests.ts";
import type { EventFormContext } from "../eventForm/useEventForm.ts";
import { nameCalendars } from "../views/calendarNames.ts";
import { EventAnswerRow } from "./EventAnswerRow.tsx";
import { EventAttachedRow } from "./EventAttachedRow.tsx";
import { EventCallRow } from "./EventCallRow.tsx";
import { EventGuestsRow } from "./EventGuestsRow.tsx";
import { EventPanelNotes } from "./EventPanelNotes.tsx";
import { EventPanelReminder } from "./EventPanelReminder.tsx";
import { EventPanelWhen } from "./EventPanelWhen.tsx";
import { findChosenAnswer } from "./panelText.ts";
import type { EventPanelView } from "./useEventPanel.ts";

interface RowsProps {
  readonly event: CalendarEventItem;
  readonly view: EventPanelView;
  readonly context: EventFormContext;
  readonly isInvited: boolean;
  readonly isBusy: boolean;
  readonly onAnswer?: ((answer: MeetingAnswer) => void) | undefined;
  readonly onAnswerInCalendar?: (() => void) | undefined;
  readonly onMessage?: (() => void) | undefined;
  /** Saves a reminder at once and says whether that worked. */
  readonly onChangeReminder: (minutes: number | null) => Promise<boolean>;
  readonly onChangeAttached: (items: ReadonlyArray<CalendarAttachedItem>) => void;
  readonly onOpenAttached: (item: CalendarAttachedItem) => void;
}

/** What is known of the event and can be changed on the spot. */
export function EventPanelRows(props: RowsProps) {
  const { event, view, context, isBusy } = props;
  const isOpen = !event.isCancelled;
  const canAnswer = props.onAnswer !== undefined || props.onAnswerInCalendar !== undefined;
  const showAnswer = isOpen && (canAnswer || props.isInvited);
  const calendars = nameCalendars(context.accounts).filter(({ id }) => id === event.accountId);
  const ownAddresses = context.accounts.map(({ address }) => address);
  const lastSend = view.meeting?.lastSend;
  const isSendInFlight = lastSend?.state === "waiting" || lastSend?.state === "sending";
  const chosen = findChosenAnswer(lastSend);
  const isAnswerForSeries =
    chosen !== undefined
      ? lastSend?.isForSeries === true
      : view.meeting?.isAnswerForSeries === true;
  const callUrl = findVideoCallUrl(event);
  return (
    <div inert={view.isSaving} className="mt-6 flex flex-col gap-3.5">
      <EventPanelWhen event={event} view={view} useUtc={context.useUtc} />
      {showAnswer && (
        <EventAnswerRow
          event={event}
          chosen={chosen}
          isForSeries={isAnswerForSeries}
          isUnknown={isAnswerUnknown(event) && view.meeting?.isAnswerUnknown !== false}
          disabled={isBusy}
          onAnswer={props.onAnswer}
          onAnswerInCalendar={props.onAnswerInCalendar}
        />
      )}
      <EventGuestsRow guests={listGuests(event, ownAddresses)} onMessage={props.onMessage} />
      {isOpen && (
        <>
          <EventCallRow
            callUrl={callUrl}
            linkUrl={event.joinUrl ?? undefined}
            place={view.form.place}
            onOpenCall={(joinUrl) =>
              openCallLobby({ eventId: event.id, title: event.title, joinUrl })
            }
          />
          {calendars.length > 0 && (
            <EventCalendarRow calendars={calendars} chosenId={event.accountId} />
          )}
          <EventPanelReminder
            event={event}
            canChange={view.canChange}
            isMeeting={view.isMeeting}
            meeting={view.meeting}
            disabled={isBusy || isSendInFlight}
            onChange={props.onChangeReminder}
          />
        </>
      )}
      {(isOpen || view.attached.length > 0) && (
        <EventAttachedRow
          items={view.attached}
          topic={event.title}
          disabled={!view.isLoaded || isBusy}
          onOpen={props.onOpenAttached}
          onChange={props.onChangeAttached}
        />
      )}
      <EventPanelNotes event={event} view={view} />
    </div>
  );
}
