import { ExternalLink, MapPin, Pencil, Trash2, Video, X } from "lucide-react";
import { useEffect, useState } from "react";

import { getCalendarMonthMeta } from "../lib/calendarDates.ts";
import { openExternalLink } from "../lib/desktopHost.ts";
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

const VIDEO_LINK_RE =
  /https?:\/\/(?:meet\.google\.com\/[^\s<>)"']+|(?:[a-z0-9-]+\.)?zoom\.us\/j\/[^\s<>)"']+|teams\.microsoft\.com\/l\/meetup-join\/[^\s<>)"']+|(?:[a-z0-9-]+\.)?webex\.com\/[^\s<>)"']+)/i;

function resolveEventJoinUrl(ev: CalendarEventItem): string | undefined {
  if (ev.joinUrl !== undefined && ev.joinUrl.trim().length > 0) return ev.joinUrl;
  const match = VIDEO_LINK_RE.exec(ev.description ?? "");
  return match?.[0];
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : "";
    })
    .replace(/&#(\d+);/g, (_m, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : "";
    });
}

function cleanEventDescription(raw: string): string {
  const withoutMeetBoilerplate = raw.replace(/-::~:~::~[\s\S]*?::~:~::-\s*/g, "");
  const plain = withoutMeetBoilerplate
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(?:p|div|tr|h[1-6])>/gi, "\n")
    .replace(/<li\b[^>]*>/gi, "\n• ")
    .replace(/<\/(?:li|ul|ol)>/gi, "\n")
    .replace(/<[^>]+>/g, "");
  return decodeHtmlEntities(plain)
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function EventDetailBody({ ev }: { readonly ev: CalendarEventItem }) {
  const joinUrl = resolveEventJoinUrl(ev);
  const cleanedText = cleanEventDescription(ev.description || ev.detail);
  return (
    <div className="mt-4 space-y-2.5 overflow-hidden rounded-[10px] border border-hairline bg-surface-subtle px-3.5 py-3 text-[13px] leading-5 text-ink-secondary">
      {ev.overlapSummary !== undefined && <OverlapCue label={ev.overlapSummary} />}
      {ev.locationName !== undefined && (
        <div className="flex items-start gap-1.5 text-[12.5px] text-ink">
          <MapPin size={13} className="mt-0.5 shrink-0 text-ink-muted" />
          <span className="min-w-0 [overflow-wrap:anywhere] break-words">
            {ev.locationName}
            {ev.locationAddress !== undefined ? ` · ${ev.locationAddress}` : ""}
          </span>
        </div>
      )}
      {joinUrl !== undefined && (
        <button
          type="button"
          onClick={() => openExternalLink(joinUrl)}
          className="inline-flex cursor-pointer items-center gap-1.5 text-[12.5px] font-medium text-ink underline-offset-2 hover:underline"
        >
          <Video size={13} className="shrink-0 text-ink-muted" />
          <span>Join video call</span>
          <ExternalLink size={11.5} className="shrink-0 text-ink-muted" />
        </button>
      )}
      {cleanedText.length > 0 && (
        <p className="[overflow-wrap:anywhere] break-words whitespace-pre-wrap">{cleanedText}</p>
      )}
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
          <div className="mt-3.5 flex items-center justify-between gap-2 rounded-[9px] border border-danger/30 bg-danger-soft px-3 py-2.5 text-[12.5px]">
            <span className="font-medium text-danger">
              Hide this event locally? (Does not alter Apple Calendar)
            </span>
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
