import { ExternalLink, MapPin, Pencil, Trash2, Video, X } from "lucide-react";
import { useEffect, useState } from "react";

import { getCalendarMonthMeta } from "../lib/calendarDates.ts";
import type {
  CalendarEventItem,
  CalendarEventMutationInput,
  RsvpStatus,
} from "../lib/workspaceTypes.ts";
import { CalendarEventEditor } from "./CalendarEventEditor.tsx";
import { ActionButton } from "./ui/action-button.tsx";
import { OverlapCue } from "./ui/overlap-cue.tsx";

interface CalendarEventModalProps {
  readonly nowMs: number;
  readonly event?: CalendarEventItem | undefined;
  readonly rsvpById: Readonly<Record<string, RsvpStatus>>;
  readonly onChangeRsvp: (inviteId: string, status: RsvpStatus) => void;
  readonly onSaveEvent: (input: CalendarEventMutationInput) => void;
  readonly onDeleteEvent: (eventId: string) => void;
  readonly onClose: () => void;
}

const RSVP_LABELS: Record<"accepted" | "maybe" | "declined", string> = {
  accepted: "Accept",
  maybe: "Maybe",
  declined: "Decline",
};

function EventDetailBody({ ev }: { readonly ev: CalendarEventItem }) {
  return (
    <div className="mt-4 space-y-2.5 rounded-[10px] border border-hairline bg-surface-subtle px-3.5 py-3 text-[13px] leading-5 text-ink-secondary">
      {ev.overlapSummary !== undefined && <OverlapCue label={ev.overlapSummary} />}
      {ev.locationName !== undefined && (
        <div className="flex items-center gap-1.5 text-[12.5px] text-ink">
          <MapPin size={13} className="shrink-0 text-ink-muted" />
          <span>
            {ev.locationName}
            {ev.locationAddress !== undefined ? ` · ${ev.locationAddress}` : ""}
          </span>
        </div>
      )}
      {ev.joinUrl !== undefined && (
        <a
          href={ev.joinUrl}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-ink underline-offset-2 hover:underline"
        >
          <Video size={13} className="shrink-0 text-ink-muted" />
          <span>Join video call</span>
          <ExternalLink size={11.5} className="shrink-0 text-ink-muted" />
        </a>
      )}
      <p>{ev.description || ev.detail}</p>
    </div>
  );
}

function EventRsvpControls(props: {
  readonly inviteId: string;
  readonly hasOverlap: boolean;
  readonly rsvpStatus: RsvpStatus | undefined;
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
  readonly label: string;
  readonly onEdit: () => void;
  readonly onDelete: () => void;
  readonly onClose: () => void;
}) {
  const btnCls =
    "inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-[6px] text-[var(--toolbar-icon)] hover:bg-surface-selected";
  return (
    <header className="flex h-[54px] shrink-0 items-center justify-between border-b border-hairline px-5">
      <span className="truncate text-[12.5px] font-medium text-ink-muted">{props.label}</span>
      <div className="inline-flex shrink-0 items-center gap-1">
        <button
          type="button"
          aria-label="Edit event"
          onClick={props.onEdit}
          className={`${btnCls} hover:text-ink`}
        >
          <Pencil size={14} />
        </button>
        <button
          type="button"
          aria-label="Delete event"
          onClick={props.onDelete}
          className={`${btnCls} hover:text-danger`}
        >
          <Trash2 size={14} />
        </button>
        <button
          type="button"
          aria-label="Close event details"
          onClick={props.onClose}
          className={`${btnCls} hover:text-ink`}
        >
          <X size={15} />
        </button>
      </div>
    </header>
  );
}

/**
 * Right-side Calendar Event Detail drawer matching Doop `06b` (348px right sheet keeping the day
 * grid visible), with Edit and danger-toned Delete Confirmation.
 */
export function CalendarEventModal(props: CalendarEventModalProps) {
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        props.onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [props]);

  const ev = props.event;
  if (ev === undefined) return null;
  if (editing) {
    return <CalendarEventEditor event={ev} onSave={props.onSaveEvent} onClose={props.onClose} />;
  }
  const inviteId = ev.inviteId;
  const rsvpStatus =
    inviteId !== undefined ? (props.rsvpById[inviteId] ?? ev.rsvpStatus) : undefined;
  const meta = getCalendarMonthMeta(props.nowMs);

  return (
    <dialog
      open
      aria-label={ev.title}
      className="airdust-popover-enter fixed inset-y-0 right-0 left-auto z-40 m-0 flex h-full w-[348px] max-w-[calc(100vw-32px)] flex-col border-0 border-l border-hairline bg-[var(--sheet-canvas)] p-0 text-ink shadow-[var(--shadow-popover)]"
    >
      <EventDrawerHeader
        label={ev.calendarLabel}
        onEdit={() => setEditing(true)}
        onDelete={() => setConfirmDelete(true)}
        onClose={props.onClose}
      />
      <div className="flex-1 overflow-y-auto p-5">
        <h2 className="text-[19px] leading-6 font-[650] tracking-[-0.02em] text-ink">{ev.title}</h2>
        <div className="mt-1 text-[13px] text-ink-secondary tabular-nums">
          {String(ev.dayOfMonth)} {meta.monthShort} {String(meta.year)} · {ev.timeRange}
        </div>
        {confirmDelete && (
          <div className="mt-3.5 flex items-center justify-between rounded-[9px] border border-danger/30 bg-danger-soft px-3 py-2.5 text-[12.5px]">
            <span className="font-medium text-danger">Delete this event?</span>
            <div className="inline-flex gap-1.5">
              <ActionButton tone="secondary" size="sm" onClick={() => setConfirmDelete(false)}>
                Keep
              </ActionButton>
              <ActionButton
                tone="danger"
                size="sm"
                onClick={() => {
                  props.onDeleteEvent(ev.id);
                  props.onClose();
                }}
              >
                Delete
              </ActionButton>
            </div>
          </div>
        )}
        <EventDetailBody ev={ev} />
        {inviteId !== undefined && (
          <EventRsvpControls
            inviteId={inviteId}
            hasOverlap={ev.overlapSummary !== undefined}
            rsvpStatus={rsvpStatus}
            onChangeRsvp={props.onChangeRsvp}
          />
        )}
      </div>
      <footer className="flex shrink-0 items-center justify-between border-t border-hairline bg-surface-subtle px-5 py-3 text-[12px] text-ink-muted">
        <span className="truncate">{ev.organizerName ?? ev.detail}</span>
        <button
          type="button"
          onClick={props.onClose}
          className="cursor-pointer font-semibold text-ink hover:underline"
        >
          Done
        </button>
      </footer>
    </dialog>
  );
}
