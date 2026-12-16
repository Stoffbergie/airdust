import type { RsvpStatus } from "../lib/workspaceTypes.ts";

function archBlockClass(status: RsvpStatus): string {
  if (status === "proposed" || status === "accepted") {
    return "bg-[var(--ev-work-bg)] text-[var(--ev-work-fg)]";
  }
  if (status === "declined") {
    return "bg-[var(--ev-past-bg)] text-ink-muted line-through opacity-55";
  }
  return "border border-dashed border-[var(--ev-pending-border)] bg-[var(--sheet-canvas)] text-[var(--ev-work-fg)]";
}

export function RsvpHorizonStrip({ rsvpStatus }: { readonly rsvpStatus: RsvpStatus }) {
  const archLeft = rsvpStatus === "proposed" ? "left-[25%]" : "left-[37.5%]";
  const showOverlap =
    rsvpStatus === "pending" || rsvpStatus === "accepted" || rsvpStatus === "maybe";

  return (
    <div className="my-5 border-y border-hairline py-4">
      <div className="relative mb-2 h-[18px] text-[12px] text-ink-muted tabular-nums">
        <span className="absolute left-0">09:00</span>
        <span className="absolute left-[25%] -translate-x-1/2">10:00</span>
        <span className="absolute left-[50%] -translate-x-1/2">11:00</span>
        <span className="absolute left-[75%] -translate-x-1/2">12:00</span>
        <span className="absolute right-0">13:00</span>
      </div>
      <div className="relative h-[104px]">
        <div className="pointer-events-none absolute inset-x-0 top-0 bottom-5">
          {["0%", "25%", "50%", "75%", "100%"].map((pos) => (
            <span key={pos} style={{ left: pos }} className="absolute inset-y-0 w-px bg-hairline" />
          ))}
        </div>
        {showOverlap && (
          <div className="pointer-events-none absolute top-[40px] left-[50%] z-[2] h-[2px] w-[6.25%] rounded-full bg-overlap" />
        )}
        <div className="pointer-events-none absolute top-0 bottom-5 left-[20%] z-[4] w-[1.5px] bg-[var(--now-line)]">
          <span className="absolute -top-[3px] -left-[3px] h-[7px] w-[7px] rounded-full bg-[var(--now-line)]" />
          <span className="absolute -bottom-[18px] left-1/2 -translate-x-1/2 text-[11px] font-semibold whitespace-nowrap text-[var(--now-line-text)] tabular-nums">
            09:48
          </span>
        </div>
        <div className="absolute top-1 left-0 z-[2] flex h-8 w-[12.5%] items-center overflow-hidden rounded-[7px] bg-[var(--ev-past-bg)] px-2.5 text-[12px] font-medium text-[var(--ev-past-fg)]">
          Standup
        </div>
        {rsvpStatus === "pending" && (
          <div className="absolute top-[46px] left-[25%] z-[2] flex h-8 w-[18.75%] items-center rounded-[7px] border border-dashed border-hairline-strong bg-surface-subtle px-2.5 text-[12px] font-medium text-ink-secondary">
            Open 10:00
          </div>
        )}
        <div
          className={`absolute top-1 z-[3] flex h-8 w-[18.75%] items-center gap-1.5 overflow-hidden rounded-[7px] px-2.5 text-[12px] font-semibold transition-all duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${archLeft} ${archBlockClass(rsvpStatus)}`}
        >
          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--ev-work-dot)]" />
          <span className="truncate">Architecture sync</span>
        </div>
        <div className="absolute top-[46px] left-[50%] z-[3] flex h-8 w-[18.75%] items-center gap-1.5 overflow-hidden rounded-[7px] bg-[var(--ev-personal-bg)] px-2.5 text-[12px] font-medium text-[var(--ev-personal-fg)]">
          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--ev-personal-dot)]" />
          <span className="truncate">Dentist</span>
        </div>
      </div>
    </div>
  );
}
