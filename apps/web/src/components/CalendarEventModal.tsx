import type { RsvpStatus } from "../lib/workspaceTypes.ts";
import { OverlayShell } from "./ui/overlay-shell.tsx";

interface CalendarEventModalProps {
  readonly rsvpStatus: RsvpStatus;
  readonly onChangeRsvp: (status: RsvpStatus) => void;
  readonly onClose: () => void;
}

export function CalendarEventModal({ rsvpStatus, onChangeRsvp, onClose }: CalendarEventModalProps) {
  return (
    <OverlayShell onClose={onClose} title="Architecture sync" widthClass="w-[380px]">
      <div className="p-5">
        <div className="text-[12px] font-medium text-ink-muted">Work calendar · Teams meeting</div>
        <h2 className="mt-1 text-[18px] font-semibold tracking-[-0.02em] text-ink">
          Architecture sync
        </h2>
        <div className="mt-0.5 text-[13px] text-ink-secondary tabular-nums">
          Tuesday, 15 Dec ·{" "}
          {rsvpStatus === "proposed" ? "10:00 – 10:45 (proposed)" : "10:30 – 11:15"}
        </div>

        <div className="mt-3.5 rounded-[9px] bg-surface-subtle px-3.5 py-2.5 text-[13px] leading-5">
          {rsvpStatus === "pending" && (
            <span className="font-medium text-danger">
              Clashes with Dentist (11:00 – 11:45 on Personal). Everyone is open at 10:00.
            </span>
          )}
          {rsvpStatus === "proposed" && (
            <span className="font-medium text-accent-deep">
              Proposed 10:00 – 10:45 to Joris. Dentist remains private.
            </span>
          )}
          {rsvpStatus === "accepted" && (
            <span className="font-medium text-ok">Accepted 10:30 – 11:15 (overlaps Dentist).</span>
          )}
          {rsvpStatus === "maybe" && <span className="font-medium text-ink">Marked as Maybe.</span>}
          {rsvpStatus === "declined" && (
            <span className="font-medium text-danger">Declined Architecture sync.</span>
          )}
        </div>

        <div className="mt-4 flex flex-col gap-2">
          <button
            type="button"
            onClick={() => onChangeRsvp("proposed")}
            className="airdust-press h-9 w-full cursor-pointer rounded-[9px] bg-accent text-[13.5px] font-semibold text-white hover:bg-accent-deep"
          >
            Propose 10:00 – 10:45
          </button>
          <div className="grid grid-cols-3 gap-2">
            {(["accepted", "maybe", "declined"] as const).map((choice) => {
              const label = { accepted: "Accept", maybe: "Maybe", declined: "Decline" }[choice];
              return (
                <button
                  key={choice}
                  type="button"
                  onClick={() => onChangeRsvp(choice)}
                  className={`airdust-press h-8 cursor-pointer rounded-[8px] border text-[13px] ${
                    rsvpStatus === choice
                      ? "border-accent bg-accent-soft font-semibold text-accent-deep"
                      : "border-hairline-strong bg-[var(--sheet-canvas)] font-medium text-ink hover:bg-surface-hover"
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <footer className="flex items-center justify-between border-t border-hairline bg-surface-subtle px-5 py-3 text-[12px] text-ink-muted">
        <span>Organizer: Joris Verhoeven</span>
        <button
          type="button"
          onClick={onClose}
          className="cursor-pointer font-semibold text-accent-deep hover:underline"
        >
          Done
        </button>
      </footer>
    </OverlayShell>
  );
}
