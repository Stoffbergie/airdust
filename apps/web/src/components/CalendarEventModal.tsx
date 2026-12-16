import { CALENDAR_EVENTS } from "../lib/mockCalendarData.ts";
import type { CalendarEventItem, RsvpStatus } from "../lib/workspaceTypes.ts";
import { ActionButton } from "./ui/action-button.tsx";
import { OverlapCue } from "./ui/overlap-cue.tsx";
import { OverlayShell } from "./ui/overlay-shell.tsx";

interface CalendarEventModalProps {
  readonly eventId: string;
  readonly rsvpById: Readonly<Record<string, RsvpStatus>>;
  readonly onChangeRsvp: (inviteId: string, status: RsvpStatus) => void;
  readonly onClose: () => void;
}

const CAL_LABELS: Record<"work" | "personal" | "teams", string> = {
  work: "Work calendar · Tidewell",
  personal: "Personal · iCloud",
  teams: "Tidewell Teams meeting",
};

const RSVP_LABELS: Record<"accepted" | "maybe" | "declined", string> = {
  accepted: "Accept",
  maybe: "Maybe",
  declined: "Decline",
};

function EventStatusCallout({
  ev,
  rsvpStatus,
  isArch,
}: {
  readonly ev: CalendarEventItem;
  readonly rsvpStatus: RsvpStatus | undefined;
  readonly isArch: boolean;
}) {
  if (ev.inviteId === undefined) {
    return <span>{ev.detail} · Synced locally on this Mac.</span>;
  }
  if (isArch && rsvpStatus === "pending") {
    return (
      <div className="flex flex-col gap-1">
        <OverlapCue label="Overlaps Dentist · 15 min" />
        <span>Dentist runs 11:00 – 11:45 on Personal. Everyone is open at 10:00.</span>
      </div>
    );
  }
  if (isArch && rsvpStatus === "proposed") {
    return (
      <span className="font-medium text-ink">
        Proposed 10:00 – 10:45 to Joris. Dentist remains private.
      </span>
    );
  }
  if (rsvpStatus === "accepted") {
    return <span className="font-medium text-ok">Accepted · Synced with Apple Calendar.</span>;
  }
  if (rsvpStatus === "maybe") {
    return <span className="font-medium text-ink">Marked as Maybe.</span>;
  }
  if (rsvpStatus === "declined") {
    return <span className="font-medium text-ink-secondary">Declined {ev.title}.</span>;
  }
  return <span>Pending response · {ev.detail}</span>;
}

export function CalendarEventModal({
  eventId,
  rsvpById,
  onChangeRsvp,
  onClose,
}: CalendarEventModalProps) {
  const ev = CALENDAR_EVENTS.find((item) => item.id === eventId) ?? CALENDAR_EVENTS[2];
  if (ev === undefined) {
    return null;
  }
  const inviteId = ev.inviteId;
  const rsvpStatus = inviteId !== undefined ? (rsvpById[inviteId] ?? "pending") : undefined;
  const isArch = ev.id === "ev-arch";
  const timeText = isArch && rsvpStatus === "proposed" ? "10:00 – 10:45 (proposed)" : ev.timeRange;

  return (
    <OverlayShell onClose={onClose} title={ev.title} widthClass="w-[400px]">
      <div className="p-5">
        <div className="text-[12px] font-medium text-ink-muted">{CAL_LABELS[ev.calendarId]}</div>
        <h2 className="mt-1 text-[18px] font-semibold tracking-[-0.02em] text-ink">{ev.title}</h2>
        <div className="mt-0.5 text-[13px] text-ink-secondary tabular-nums">
          {String(ev.dayOfMonth)} Dec 2026 · {timeText}
        </div>

        <div className="mt-3.5 rounded-[9px] bg-surface-subtle px-3.5 py-2.5 text-[13px] leading-5 text-ink-secondary">
          <EventStatusCallout ev={ev} rsvpStatus={rsvpStatus} isArch={isArch} />
        </div>

        {inviteId !== undefined && (
          <div className="mt-4 flex flex-col gap-2">
            {isArch && (
              <ActionButton
                tone="primary"
                size="md"
                className="w-full"
                onClick={() => onChangeRsvp(inviteId, "proposed")}
              >
                Propose 10:00 – 10:45
              </ActionButton>
            )}
            <div className="grid grid-cols-3 gap-2">
              {(["accepted", "maybe", "declined"] as const).map((choice) => (
                <ActionButton
                  key={choice}
                  tone={rsvpStatus === choice ? "primary" : "secondary"}
                  size="sm"
                  onClick={() => onChangeRsvp(inviteId, choice)}
                >
                  {RSVP_LABELS[choice]}
                </ActionButton>
              ))}
            </div>
          </div>
        )}
      </div>

      <footer className="flex items-center justify-between border-t border-hairline bg-surface-subtle px-5 py-3 text-[12px] text-ink-muted">
        <span>{ev.detail}</span>
        <button
          type="button"
          onClick={onClose}
          className="cursor-pointer font-semibold text-ink hover:underline"
        >
          Done
        </button>
      </footer>
    </OverlayShell>
  );
}
