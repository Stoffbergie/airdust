import { Pencil, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { isWritableCalendar } from "../lib/calendarEventDraft.ts";
import { formatEventWhen } from "../lib/calendarEventTimes.ts";
import {
  MAX_DRAWER_WIDTH,
  MIN_DRAWER_WIDTH,
  useResizableDrawerWidth,
} from "../lib/useResizableDrawerWidth.ts";
import type {
  AccountSummary,
  CalendarEventItem,
  CalendarEventMutationInput,
  RsvpStatus,
} from "../lib/workspaceTypes.ts";
import { CalendarEventChanges, type EventChangeRequest } from "./CalendarEventChanges.tsx";
import { CalendarEventDetailBody } from "./CalendarEventDetailBody.tsx";
import { CalendarEventEditor, type EventEditorTarget } from "./CalendarEventEditor.tsx";
import { CalendarInviteAnswer } from "./CalendarInviteAnswer.tsx";
import { ActionButton } from "./ui/action-button.tsx";
import { DrawerResizeHandle } from "./ui/drawer-resize-handle.tsx";

interface CalendarEventModalProps {
  readonly event: CalendarEventItem | null | undefined;
  readonly accounts: ReadonlyArray<AccountSummary>;
  readonly useUtc: boolean;
  readonly canWrite: boolean;
  readonly onChangeRsvp: (inviteId: string, status: RsvpStatus) => void;
  readonly onAnswerInCalendar: (eventId: string) => Promise<void>;
  readonly onSaveEvent: (input: CalendarEventMutationInput) => Promise<boolean>;
  readonly onAllowWriteback: () => Promise<boolean>;
  readonly onDeleteEvent: (eventId: string) => Promise<boolean>;
  readonly onDiscardKeptEdit: (eventId: string) => Promise<boolean>;
  readonly onClose: () => void;
}

const RSVP_LABELS: Record<"accepted" | "maybe" | "declined", string> = {
  accepted: "Accept",
  maybe: "Maybe",
  declined: "Decline",
};

const DRAWER_CLASS =
  "airdust-drawer-right-enter fixed inset-y-0 right-0 left-auto z-40 m-0 flex h-full max-w-[calc(100vw-32px)] flex-col border-0 border-l border-hairline bg-[var(--sheet-canvas)] p-0 text-ink shadow-[var(--shadow-popover)]";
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
  readonly canEdit: boolean;
  readonly busy: boolean;
  readonly onEdit: () => void;
  readonly onDelete: () => void;
  readonly onClose: () => void;
}) {
  return (
    <header className="flex h-[54px] shrink-0 items-center justify-end border-b border-hairline px-5">
      <div className="inline-flex shrink-0 items-center gap-1">
        {props.canEdit && (
          <>
            <button
              type="button"
              aria-label="Edit event"
              disabled={props.busy}
              onClick={props.onEdit}
              className={`${HEADER_BUTTON_CLASS} hover:text-ink`}
            >
              <Pencil size={14} />
            </button>
            <button
              type="button"
              aria-label="Delete event"
              disabled={props.busy}
              onClick={props.onDelete}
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

function MissingEventDrawer(props: { readonly widthPx: number; readonly onClose: () => void }) {
  return (
    <dialog
      open
      aria-label="Event not found"
      style={{ width: `${String(props.widthPx)}px` }}
      className={DRAWER_CLASS}
    >
      <header className="flex h-[54px] shrink-0 items-center justify-end border-b border-hairline px-5">
        <button
          type="button"
          aria-label="Close event details"
          onClick={props.onClose}
          className={`${HEADER_BUTTON_CLASS} hover:text-ink`}
        >
          <X size={15} />
        </button>
      </header>
      <p className="p-5 text-[13.5px] text-ink-secondary">
        This event is no longer in your calendar.
      </p>
    </dialog>
  );
}

/** Whether an older version kept the event in Airdust alone, so it has yet to get a calendar. */
function isInNoCalendar(ev: CalendarEventItem): boolean {
  return ev.onlyInAirdust && ev.id.startsWith("ev-local-");
}

function toEditorTarget(
  event: CalendarEventItem,
  accounts: ReadonlyArray<AccountSummary>,
): EventEditorTarget {
  if (!isInNoCalendar(event)) return { kind: "existing", event };
  const { startAt, endAt, isAllDay, accountId } = event;
  const calendars = accounts.filter(isWritableCalendar);
  return { kind: "new", event, startAt, endAt, isAllDay, accountId, calendars };
}

/** Closes this drawer after a change, but not whatever was opened while the change was running. */
function useCloseIfOpen(onClose: () => void): () => void {
  const isOpen = useRef(true);
  useEffect(() => {
    isOpen.current = true;
    return () => {
      isOpen.current = false;
    };
  }, []);
  return () => {
    if (isOpen.current) onClose();
  };
}

/**
 * Resizable right-side Calendar Event Detail drawer with slide-in transition, built-in collapsible
 * description, and Edit/Delete actions.
 */
export function CalendarEventModal(props: CalendarEventModalProps) {
  const [editing, setEditing] = useState<CalendarEventItem | null>(null);
  const [request, setRequest] = useState<EventChangeRequest | null>(null);
  const [busy, setBusy] = useState(false);
  const { widthPx, startResize, stepResize } = useResizableDrawerWidth();

  const { onClose } = props;
  const closeIfOpen = useCloseIfOpen(onClose);
  const editorEvent = request === "edit" && props.canWrite ? editing : null;
  useEffect(() => {
    if (editorEvent !== null) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, editorEvent]);

  if (editorEvent !== null) {
    return (
      <CalendarEventEditor
        target={toEditorTarget(editorEvent, props.accounts)}
        useUtc={props.useUtc}
        onSave={props.onSaveEvent}
        onCancel={() => setRequest(null)}
        onSaved={closeIfOpen}
      />
    );
  }
  const ev = props.event;
  if (ev === undefined) return null;
  if (ev === null) return <MissingEventDrawer widthPx={widthPx} onClose={onClose} />;
  const inviteId = ev.inviteId;
  const edit = () => {
    setEditing(ev);
    setRequest("edit");
  };
  const organizerText = ev.organizerName?.trim() || "";

  return (
    <dialog
      open
      aria-label={ev.title}
      style={{ width: `${String(widthPx)}px` }}
      className={DRAWER_CLASS}
    >
      <DrawerResizeHandle
        widthPx={widthPx}
        minWidth={MIN_DRAWER_WIDTH}
        maxWidth={MAX_DRAWER_WIDTH}
        onStartResize={startResize}
        onStepResize={stepResize}
      />
      <EventDrawerHeader
        canEdit={ev.canEdit}
        busy={busy}
        onEdit={edit}
        onDelete={() => setRequest("delete")}
        onClose={props.onClose}
      />
      <div className="flex-1 overflow-y-auto p-5">
        <h2 className="text-[19px] leading-6 font-[650] tracking-[-0.02em] text-ink">{ev.title}</h2>
        <div className="mt-1 text-[13px] text-ink-secondary tabular-nums">
          {formatEventWhen(ev, props.useUtc)}
        </div>
        <CalendarEventChanges
          event={ev}
          canWrite={props.canWrite}
          request={request}
          busy={busy}
          onBusy={setBusy}
          onRequest={setRequest}
          onAllowWriteback={props.onAllowWriteback}
          onDelete={() => props.onDeleteEvent(ev.id)}
          onDiscardKeptEdit={() => props.onDiscardKeptEdit(ev.id)}
          onChooseCalendar={isInNoCalendar(ev) ? edit : undefined}
          onSaveToCalendar={() => props.onSaveEvent({ id: ev.id })}
          onDone={closeIfOpen}
        />
        <CalendarEventDetailBody ev={ev} />
        {ev.rsvpCapability === "calendar_handoff" && (
          <CalendarInviteAnswer event={ev} onAnswerInCalendar={props.onAnswerInCalendar} />
        )}
        {inviteId !== undefined && ev.rsvpCapability === "teams_native" && (
          <EventRsvpControls
            inviteId={inviteId}
            hasOverlap={ev.overlapSummary !== undefined}
            rsvpStatus={ev.rsvpStatus}
            onChangeRsvp={props.onChangeRsvp}
          />
        )}
      </div>
      {organizerText.length > 0 && (
        <footer className="flex shrink-0 items-center border-t border-hairline bg-surface-subtle px-5 py-3 text-[12px] text-ink-muted">
          <span className="truncate">{organizerText}</span>
        </footer>
      )}
    </dialog>
  );
}
