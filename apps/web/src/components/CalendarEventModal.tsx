import { Pencil, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { formatEventWhen } from "../lib/calendarEventTimes.ts";
import type { EventFormTarget } from "../lib/event/eventForm.ts";
import type { EventFormContext } from "../lib/event/useEventForm.ts";
import {
  MAX_DRAWER_WIDTH,
  MIN_DRAWER_WIDTH,
  useResizableDrawerWidth,
} from "../lib/useResizableDrawerWidth.ts";
import { useShownEvent } from "../lib/useShownEvent.ts";
import type {
  CalendarEventItem,
  CalendarEventMutationInput,
  RsvpStatus,
} from "../lib/workspaceTypes.ts";
import { CalendarEventChanges, type EventChangeRequest } from "./CalendarEventChanges.tsx";
import { CalendarEventDetailBody } from "./CalendarEventDetailBody.tsx";
import { CalendarInviteAnswer } from "./CalendarInviteAnswer.tsx";
import { EventForm } from "./event/EventForm.tsx";
import { ActionButton } from "./ui/action-button.tsx";
import { DrawerResizeHandle } from "./ui/drawer-resize-handle.tsx";
import { SideDrawer } from "./ui/side-drawer.tsx";

interface CalendarEventModalProps {
  readonly isOpen: boolean;
  readonly eventId: string;
  readonly event: CalendarEventItem | null | undefined;
  readonly formContext: EventFormContext;
  readonly canWrite: boolean;
  readonly onChangeRsvp: (inviteId: string, status: RsvpStatus) => void;
  readonly onAnswerInCalendar: (eventId: string) => Promise<void>;
  readonly onSaveEvent: (input: CalendarEventMutationInput) => Promise<boolean>;
  readonly onAllowWriteback: () => Promise<boolean>;
  readonly onShowCalendar: (accountId: string) => void;
  readonly onDeleteEvent: (eventId: string) => Promise<boolean>;
  readonly onDiscardKeptEdit: (eventId: string) => Promise<boolean>;
  readonly onClose: () => void;
}

const RSVP_LABELS: Record<"accepted" | "maybe" | "declined", string> = {
  accepted: "Accept",
  maybe: "Maybe",
  declined: "Decline",
};

const HEADER_BUTTON_CLASS =
  "inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-[6px] text-[var(--toolbar-icon)] hover:bg-surface-selected disabled:cursor-default disabled:opacity-40";

function EventRsvpControls(props: {
  readonly inviteId: string;
  readonly hasOverlap: boolean;
  readonly rsvpStatus: RsvpStatus;
  readonly onChangeRsvp: (inviteId: string, status: RsvpStatus) => void;
}) {
  return (
    <div className="mt-4 flex flex-col gap-2">
      {props.hasOverlap && props.rsvpStatus === "pending" && (
        <ActionButton
          tone="primary"
          size="md"
          className="w-full"
          onClick={() => props.onChangeRsvp(props.inviteId, "proposed")}
        >
          Propose open slot
        </ActionButton>
      )}
      <div className="grid grid-cols-3 gap-2">
        {(["accepted", "maybe", "declined"] as const).map((choice) => (
          <ActionButton
            key={choice}
            tone={props.rsvpStatus === choice ? "primary" : "secondary"}
            size="sm"
            onClick={() => props.onChangeRsvp(props.inviteId, choice)}
          >
            {RSVP_LABELS[choice]}
          </ActionButton>
        ))}
      </div>
    </div>
  );
}

function EventDrawerHeader(props: {
  readonly change?:
    | { readonly busy: boolean; readonly onEdit: () => void; readonly onDelete: () => void }
    | undefined;
  readonly isCurrent: boolean;
  readonly onClose: () => void;
}) {
  return (
    <header className="flex h-[54px] shrink-0 items-center justify-end border-b border-hairline px-5">
      <div className="inline-flex shrink-0 items-center gap-1">
        {props.change !== undefined && (
          <>
            <button
              type="button"
              aria-label="Edit event"
              inert={!props.isCurrent}
              disabled={props.change.busy}
              onClick={props.change.onEdit}
              className={`${HEADER_BUTTON_CLASS} hover:text-ink`}
            >
              <Pencil size={14} />
            </button>
            <button
              type="button"
              aria-label="Delete event"
              inert={!props.isCurrent}
              disabled={props.change.busy}
              onClick={props.change.onDelete}
              className={`${HEADER_BUTTON_CLASS} hover:text-danger`}
            >
              <Trash2 size={14} />
            </button>
          </>
        )}
        <button
          type="button"
          aria-label="Close event details"
          onClick={props.onClose}
          className={`${HEADER_BUTTON_CLASS} hover:text-ink`}
        >
          <X size={15} />
        </button>
      </div>
    </header>
  );
}

/** Whether an older version kept the event in Airdust alone, so it has yet to get a calendar. */
function isInNoCalendar(ev: CalendarEventItem): boolean {
  return ev.onlyInAirdust && ev.id.startsWith("ev-local-");
}

function toFormTarget(event: CalendarEventItem): EventFormTarget {
  if (!isInNoCalendar(event)) return { kind: "existing", event };
  return { kind: "new", event, times: event, accountId: event.accountId };
}

/** Leaves an Escape alone that already closed something in front, like the editor. */
function useCloseOnEscape(isActive: boolean, onClose: () => void): void {
  useEffect(() => {
    if (!isActive) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, isActive]);
}

/** Closes this drawer after a change, but not whatever was opened while the change was running. */
function useCloseIfOpen(isOpen: boolean, onClose: () => void): () => void {
  const isStillOpen = useRef(isOpen);
  useEffect(() => {
    isStillOpen.current = isOpen;
    return () => {
      isStillOpen.current = false;
    };
  }, [isOpen]);
  return () => {
    if (isStillOpen.current) onClose();
  };
}

function EventBody(props: {
  readonly view: CalendarEventModalProps;
  readonly event: CalendarEventItem;
  readonly isCurrent: boolean;
  readonly request: EventChangeRequest | null;
  readonly busy: boolean;
  readonly onBusy: (busy: boolean) => void;
  readonly onRequest: (request: EventChangeRequest | null) => void;
  readonly onEdit: () => void;
  readonly onDone: () => void;
}) {
  const { view, event: ev } = props;
  const inviteId = ev.inviteId;
  const organizerText = ev.organizerName?.trim() || "";
  return (
    <>
      <div inert={!props.isCurrent} className="flex-1 overflow-y-auto p-5">
        <h2 className="text-[19px] leading-6 font-[650] tracking-[-0.02em] text-ink">{ev.title}</h2>
        <div className="mt-1 text-[13px] text-ink-secondary tabular-nums">
          {formatEventWhen(ev, view.formContext.useUtc)}
        </div>
        <CalendarEventChanges
          event={ev}
          canWrite={view.canWrite}
          request={props.request}
          busy={props.busy}
          onBusy={props.onBusy}
          onRequest={props.onRequest}
          onAllowWriteback={view.onAllowWriteback}
          onDelete={() => view.onDeleteEvent(ev.id)}
          onDiscardKeptEdit={() => view.onDiscardKeptEdit(ev.id)}
          onChooseCalendar={isInNoCalendar(ev) ? props.onEdit : undefined}
          onSaveToCalendar={() => view.onSaveEvent({ id: ev.id })}
          onDone={props.onDone}
        />
        <CalendarEventDetailBody ev={ev} />
        {ev.rsvpCapability === "calendar_handoff" && (
          <CalendarInviteAnswer event={ev} onAnswerInCalendar={view.onAnswerInCalendar} />
        )}
        {inviteId !== undefined && ev.rsvpCapability === "teams_native" && (
          <EventRsvpControls
            inviteId={inviteId}
            hasOverlap={ev.overlapSummary !== undefined}
            rsvpStatus={ev.rsvpStatus}
            onChangeRsvp={view.onChangeRsvp}
          />
        )}
      </div>
      {organizerText.length > 0 && (
        <footer className="flex shrink-0 items-center border-t border-hairline bg-surface-subtle px-5 py-3 text-[12px] text-ink-muted">
          <span className="truncate">{organizerText}</span>
        </footer>
      )}
    </>
  );
}

/**
 * The opened event. Its editor holds a copy, so it stays when the event goes away meanwhile. Once
 * another event is chosen it is no longer current, and nothing here can be changed.
 */
function EventDetails(props: {
  readonly view: CalendarEventModalProps;
  readonly event: CalendarEventItem | null;
  readonly isOpen: boolean;
  readonly isCurrent: boolean;
}) {
  const { view, event, isOpen, isCurrent } = props;
  const [editing, setEditing] = useState<CalendarEventItem | null>(null);
  const [request, setRequest] = useState<EventChangeRequest | null>(null);
  const [busy, setBusy] = useState(false);
  const closeIfOpen = useCloseIfOpen(isCurrent, view.onClose);
  const editorEvent = isOpen && request === "edit" && view.canWrite ? editing : null;
  useCloseOnEscape(isOpen && editorEvent === null, view.onClose);
  const edit = () => {
    setEditing(event);
    setRequest("edit");
  };
  const change = { busy, onEdit: edit, onDelete: () => setRequest("delete") };

  return (
    <>
      <EventDrawerHeader
        change={event?.canEdit === true ? change : undefined}
        isCurrent={isCurrent}
        onClose={view.onClose}
      />
      {event === null ? (
        <p className="p-5 text-[13.5px] text-ink-secondary">
          This event is no longer in your calendar.
        </p>
      ) : (
        <EventBody
          view={view}
          event={event}
          isCurrent={isCurrent}
          request={request}
          busy={busy}
          onBusy={setBusy}
          onRequest={setRequest}
          onEdit={edit}
          onDone={closeIfOpen}
        />
      )}
      {editorEvent !== null && (
        <EventForm
          target={toFormTarget(editorEvent)}
          context={view.formContext}
          canWrite={view.canWrite}
          onAllowWriteback={view.onAllowWriteback}
          onClose={() => setRequest(null)}
          onSaved={({ accountId }) => {
            if (toFormTarget(editorEvent).kind === "new") view.onShowCalendar(accountId);
            closeIfOpen();
          }}
        />
      )}
    </>
  );
}

/**
 * Resizable right-side Calendar Event Detail drawer with built-in collapsible description, and
 * Edit/Delete actions. Stays mounted, so moving to another event swaps what it holds in place.
 */
export function CalendarEventModal(props: CalendarEventModalProps) {
  const { isOpen, event, contentKey } = useShownEvent(props.isOpen, props.eventId, props.event);
  const { widthPx, startResize, stepResize } = useResizableDrawerWidth(isOpen);
  useCloseOnEscape(props.isOpen && !isOpen, props.onClose);
  return (
    <SideDrawer isOpen={isOpen} label={event?.title ?? "Event not found"} widthPx={widthPx}>
      <DrawerResizeHandle
        widthPx={widthPx}
        minWidth={MIN_DRAWER_WIDTH}
        maxWidth={MAX_DRAWER_WIDTH}
        onStartResize={startResize}
        onStepResize={stepResize}
      />
      {event !== undefined && (
        <EventDetails
          key={contentKey}
          view={props}
          event={event}
          isOpen={isOpen}
          isCurrent={isOpen && props.event !== undefined}
        />
      )}
    </SideDrawer>
  );
}
