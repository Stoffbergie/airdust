import { Pencil, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { formatEventWhen } from "../lib/calendarEventTimes.ts";
import type {
  CalendarEventItem,
  CalendarEventMutationInput,
  RsvpStatus,
} from "../lib/workspaceTypes.ts";
import { CalendarEventDetailBody } from "./CalendarEventDetailBody.tsx";
import { CalendarEventEditor } from "./CalendarEventEditor.tsx";
import { ActionButton } from "./ui/action-button.tsx";
import { DrawerResizeHandle } from "./ui/drawer-resize-handle.tsx";

interface CalendarEventModalProps {
  readonly event?: CalendarEventItem | undefined;
  readonly useUtc: boolean;
  readonly rsvpById: Readonly<Record<string, RsvpStatus>>;
  readonly onChangeRsvp: (inviteId: string, status: RsvpStatus) => void;
  readonly onSaveEvent: (input: CalendarEventMutationInput) => Promise<boolean>;
  readonly onDeleteEvent: (eventId: string) => void;
  readonly onClose: () => void;
}

const RSVP_LABELS: Record<"accepted" | "maybe" | "declined", string> = {
  accepted: "Accept",
  maybe: "Maybe",
  declined: "Decline",
};

const DRAWER_WIDTH_STORAGE_KEY = "airdust.calendarDrawerWidth";
const DEFAULT_DRAWER_WIDTH = 368;
const MIN_DRAWER_WIDTH = 300;
const MAX_DRAWER_WIDTH = 720;

function readSavedDrawerWidth(): number {
  try {
    const raw = window.localStorage.getItem(DRAWER_WIDTH_STORAGE_KEY);
    const parsed = raw !== null ? Number(raw) : Number.NaN;
    if (Number.isFinite(parsed)) {
      return Math.max(MIN_DRAWER_WIDTH, Math.min(MAX_DRAWER_WIDTH, Math.round(parsed)));
    }
  } catch {
    return DEFAULT_DRAWER_WIDTH;
  }
  return DEFAULT_DRAWER_WIDTH;
}

function clampDrawerWidth(rawWidth: number): number {
  const maxAllowed = Math.min(MAX_DRAWER_WIDTH, Math.max(MIN_DRAWER_WIDTH, window.innerWidth - 64));
  return Math.max(MIN_DRAWER_WIDTH, Math.min(maxAllowed, Math.round(rawWidth)));
}

function saveDrawerWidth(width: number): void {
  try {
    window.localStorage.setItem(DRAWER_WIDTH_STORAGE_KEY, String(width));
  } catch {
    void 0;
  }
}

function useResizableDrawerWidth() {
  const [widthPx, setWidthPx] = useState<number>(readSavedDrawerWidth);
  const cleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => () => cleanupRef.current?.(), []);

  const startResize = (startX: number) => {
    cleanupRef.current?.();
    const initialWidth = widthPx;
    const onMove = (moveEvent: PointerEvent) => {
      setWidthPx(clampDrawerWidth(initialWidth + (startX - moveEvent.clientX)));
    };
    const finish = (endEvent: PointerEvent) => {
      cleanup();
      const finalWidth = clampDrawerWidth(initialWidth + (startX - endEvent.clientX));
      setWidthPx(finalWidth);
      saveDrawerWidth(finalWidth);
    };
    const cleanup = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
      cleanupRef.current = null;
    };
    cleanupRef.current = cleanup;
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
  };

  const stepResize = (deltaPx: number) => {
    const next = clampDrawerWidth(widthPx + deltaPx);
    setWidthPx(next);
    saveDrawerWidth(next);
  };

  return { widthPx, startResize, stepResize };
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
  readonly onEdit: () => void;
  readonly onDelete: () => void;
  readonly onClose: () => void;
}) {
  const btnCls =
    "inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-[6px] text-[var(--toolbar-icon)] hover:bg-surface-selected";
  return (
    <header className="flex h-[54px] shrink-0 items-center justify-end border-b border-hairline px-5">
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
 * Resizable right-side Calendar Event Detail drawer with slide-in transition, built-in collapsible
 * description, and Edit/Delete actions.
 */
export function CalendarEventModal(props: CalendarEventModalProps) {
  const [editing, setEditing] = useState<CalendarEventItem | null>(null);
  const [confirmDeleteFor, setConfirmDeleteFor] = useState<string | null>(null);
  const { widthPx, startResize, stepResize } = useResizableDrawerWidth();

  const { onClose } = props;
  useEffect(() => {
    if (editing !== null) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, editing]);

  if (editing !== null) {
    return (
      <CalendarEventEditor
        event={editing}
        useUtc={props.useUtc}
        onSave={props.onSaveEvent}
        onCancel={() => setEditing(null)}
        onSaved={onClose}
      />
    );
  }
  const ev = props.event;
  if (ev === undefined) return null;
  const confirmDelete = confirmDeleteFor === ev.id;
  const inviteId = ev.inviteId;
  const rsvpStatus =
    inviteId !== undefined ? (props.rsvpById[inviteId] ?? ev.rsvpStatus) : undefined;
  const organizerText = ev.organizerName?.trim() || "";

  return (
    <dialog
      open
      aria-label={ev.title}
      style={{ width: `${String(widthPx)}px` }}
      className="airdust-drawer-right-enter fixed inset-y-0 right-0 left-auto z-40 m-0 flex h-full max-w-[calc(100vw-32px)] flex-col border-0 border-l border-hairline bg-[var(--sheet-canvas)] p-0 text-ink shadow-[var(--shadow-popover)]"
    >
      <DrawerResizeHandle
        widthPx={widthPx}
        minWidth={MIN_DRAWER_WIDTH}
        maxWidth={MAX_DRAWER_WIDTH}
        onStartResize={startResize}
        onStepResize={stepResize}
      />
      <EventDrawerHeader
        onEdit={() => setEditing(ev)}
        onDelete={() => setConfirmDeleteFor(ev.id)}
        onClose={props.onClose}
      />
      <div className="flex-1 overflow-y-auto p-5">
        <h2 className="text-[19px] leading-6 font-[650] tracking-[-0.02em] text-ink">{ev.title}</h2>
        <div className="mt-1 text-[13px] text-ink-secondary tabular-nums">
          {formatEventWhen(ev, props.useUtc)}
        </div>
        {confirmDelete && (
          <div className="mt-3.5 flex items-center justify-between gap-2 rounded-[9px] border border-danger/30 bg-danger-soft px-3 py-2.5 text-[12.5px]">
            <span className="font-medium text-danger">Delete this event?</span>
            <div className="inline-flex gap-1.5">
              <ActionButton tone="secondary" size="sm" onClick={() => setConfirmDeleteFor(null)}>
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
        <CalendarEventDetailBody ev={ev} />
        {inviteId !== undefined && (
          <EventRsvpControls
            inviteId={inviteId}
            hasOverlap={ev.overlapSummary !== undefined}
            rsvpStatus={rsvpStatus}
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
