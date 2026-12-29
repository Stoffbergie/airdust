import type { CalendarAttachedItem } from "@airdust/contracts";

import { listGuests } from "../../lib/event/eventGuests.ts";
import { useShowInCalendar } from "../../lib/event/openEvent.ts";
import { describeMoment } from "../../lib/event/panelText.ts";
import { useCloseOnEmptySpace } from "../../lib/event/useCloseOnEmptySpace.ts";
import type { EventFormContext } from "../../lib/event/useEventForm.ts";
import { type EventPanelView, useEventPanel } from "../../lib/event/useEventPanel.ts";
import { keepWithEvent, usePanelSteps } from "../../lib/event/usePanelSteps.ts";
import { useMeetingCall } from "../../lib/meetingCall.ts";
import type { Clock } from "../../lib/useClock.ts";
import type { CalendarEventItem } from "../../lib/workspaceTypes.ts";
import { AllowCalendarChanges } from "../AllowCalendarChanges.tsx";
import { ClashLine } from "../ui/clash-line.tsx";
import { EventPanelEnd } from "./EventPanelEnd.tsx";
import { EventPanelHeader } from "./EventPanelHeader.tsx";
import { EventPanelRows } from "./EventPanelRows.tsx";
import { EventSendTrouble } from "./EventSendTrouble.tsx";

interface EventPanelProps {
  readonly event: CalendarEventItem;
  readonly context: EventFormContext;
  /** Whether the panel is open and about the event that was chosen last. */
  readonly isCurrent: boolean;
  readonly canWrite: boolean;
  /** Whether an older version kept the event in Airdust alone, so it has yet to get a calendar. */
  readonly isInNoCalendar: boolean;
  readonly onAllowWriteback: () => Promise<boolean>;
  readonly onEdit: () => void;
  readonly onClose: () => void;
  /** Closes the panel after its event went away. */
  readonly onDone: () => void;
  /** Follows an event when EventKit gives it a new id on save. */
  readonly onSavedEventId?: ((eventId: string) => void) | undefined;
  readonly onDeleteEvent: (eventId: string) => Promise<boolean>;
  readonly onSaveToCalendar: (eventId: string) => Promise<boolean>;
  readonly onDiscardKeptEdit: (eventId: string) => Promise<boolean>;
  readonly onOpenInCalendar: (eventId: string) => Promise<void>;
  readonly onMessage: (event: CalendarEventItem) => void;
  readonly onOpenAttached: (item: CalendarAttachedItem) => void;
}

function describeHomeless(props: EventPanelProps, steps: ReturnType<typeof usePanelSteps>) {
  const { event, isInNoCalendar } = props;
  if (!event.onlyInAirdust) return undefined;
  if (!event.canEdit) {
    return {
      text: "Your change is only in Airdust",
      action: {
        label: "Discard it",
        onClick: () => void steps.run(() => props.onDiscardKeptEdit(event.id)),
      },
    };
  }
  const saveThere = () => void steps.runAllowed(() => props.onSaveToCalendar(event.id));
  return {
    text: "Only in Airdust",
    action: { label: "Add to calendar", onClick: isInNoCalendar ? props.onEdit : saveThere },
  };
}

function isOwnOrganizer(
  event: CalendarEventItem,
  ownAddresses: ReadonlyArray<string>,
  meeting: EventPanelView["meeting"],
): boolean {
  if (event.organizerName === "You" || meeting?.canChange === true) return true;
  const email = event.organizerEmail?.toLowerCase() ?? "";
  if (email === "") return false;
  const self = event.attendees.find(({ role }) => role === "You");
  if (self !== undefined && self.email !== "") return self.email.toLowerCase() === email;
  return ownAddresses.some((address) => address.toLowerCase() === email);
}

/** How far away the event is, or since when its call is on. */
function EventMoment(props: {
  readonly event: CalendarEventItem;
  readonly view: EventPanelView;
  readonly clock: Clock;
}) {
  const { event, view, clock } = props;
  const call = useMeetingCall(event);
  const times = view.isMoved ? view.form.times : undefined;
  return (
    <p className="mt-[3px] text-[14px] leading-5 text-ink-muted">
      {describeMoment(event, times, { ...clock, call })}
      <span hidden={!view.isSaving} className="airdust-late" style={{ animationDelay: "1s" }}>
        {" · Saving"}
      </span>
    </p>
  );
}

/** What the reader can do with the event. */
function listChoices({ event, context, isInNoCalendar }: EventPanelProps, view: EventPanelView) {
  const { meeting, canChange, canRemove, canAnswer } = view;
  const isOpen = !event.isCancelled;
  const ownAddresses = context.accounts.map(({ address }) => address);
  const isInvited =
    event.attendees.some(({ role }) => role === "You") &&
    !isOwnOrganizer(event, ownAddresses, meeting);
  const isInCalendar =
    event.isUnsent !== true && !isInNoCalendar && event.accountId.startsWith("calendar:");
  return {
    edit: isOpen && (canChange || isInNoCalendar),
    remove: isOpen && canRemove,
    isInvited,
    answer: canAnswer,
    answerInCalendar:
      isInvited && meeting !== undefined && !canAnswer && !event.past && isInCalendar,
    openInCalendar: isInCalendar,
    message:
      isOpen && listGuests(event, ownAddresses).some(({ person }) => person.email.includes("@")),
  };
}

/** The event that was clicked, in the rows of the form. What is changed here is saved below. */
export function EventPanel(props: EventPanelProps) {
  const { event, context, isCurrent } = props;
  const view = useEventPanel(event, context, props.isInNoCalendar);
  useShowInCalendar(event, view, isCurrent, context.useUtc);
  useCloseOnEmptySpace(isCurrent && !view.hasChanges, props.onClose);
  const steps = usePanelSteps(event, view, {
    canWrite: props.canWrite,
    isInNoCalendar: props.isInNoCalendar,
    useUtc: context.useUtc,
    onAllowWriteback: props.onAllowWriteback,
    onDeleteEvent: props.onDeleteEvent,
    onDone: props.onDone,
    onSavedEventId: props.onSavedEventId,
  });
  const can = listChoices(props, view);
  const openInCalendar = () => void props.onOpenInCalendar(event.id);

  return (
    <>
      <EventPanelHeader
        eventId={event.id}
        isCurrent={isCurrent}
        onEdit={isCurrent && can.edit && !steps.isBusy ? props.onEdit : undefined}
        onDelete={isCurrent && can.remove ? steps.askToDelete : undefined}
        isSaving={view.isSaving}
        isDeleting={steps.question !== undefined}
        onClose={props.onClose}
      />
      <div inert={!isCurrent} className="flex min-h-0 flex-1 flex-col">
        <div className="min-h-0 flex-1 overflow-y-auto px-[22px] pt-1 pb-5">
          <h2
            className={`text-[27px] leading-[34px] font-[650] tracking-[-0.024em] text-balance [overflow-wrap:anywhere] ${
              event.isCancelled ? "text-ink-muted line-through" : "text-ink"
            }`}
          >
            {event.title}
          </h2>
          <EventMoment event={event} view={view} clock={context} />
          <EventSendTrouble
            send={view.meeting?.lastSend}
            isBusy={steps.isBusy}
            onRetry={(outboxId) => void steps.sendAgain(outboxId)}
            onOpenInCalendar={can.openInCalendar ? openInCalendar : undefined}
          />
          {view.extrasFailed && (
            <div className="mt-3">
              <ClashLine
                size="sm"
                color="var(--flag)"
                label="Could not load this event"
                wayOut={{ label: "Try again", onClick: view.retryExtras }}
              />
            </div>
          )}
          <EventPanelRows
            event={event}
            view={view}
            context={context}
            isInvited={can.isInvited}
            isBusy={steps.isBusy}
            onAnswer={can.answer ? (answer) => void steps.answer(answer) : undefined}
            onAnswerInCalendar={can.answerInCalendar ? openInCalendar : undefined}
            onMessage={can.message ? () => props.onMessage(event) : undefined}
            onChangeReminder={steps.saveReminder}
            onChangeAttached={(items) =>
              void steps.run(async () => {
                const ok = await keepWithEvent(event.id, items);
                if (ok) view.setAttached(items);
                return ok;
              })
            }
            onOpenAttached={props.onOpenAttached}
          />
        </div>
        {steps.isAskingToAllow ? (
          <div className="flex shrink-0 flex-col items-start gap-3 border-t border-hairline px-[22px] py-4 text-[14px] leading-5 text-ink-secondary">
            <AllowCalendarChanges onAllow={steps.allow} onCancel={steps.stopAsking} />
          </div>
        ) : (
          <EventPanelEnd
            event={event}
            view={view}
            context={context}
            isBusy={steps.isBusy}
            question={steps.question}
            homeless={describeHomeless(props, steps)}
            onKeep={steps.stopAsking}
            onDelete={() => void steps.remove()}
            onSave={() => void steps.save()}
            onAsk={() => void steps.askForTime()}
          />
        )}
      </div>
    </>
  );
}
