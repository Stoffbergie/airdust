import { CalendarDays, CheckCircle2, Clock } from "lucide-react";

import type { InboxItem, RsvpStatus } from "../lib/workspaceTypes.ts";
import { AvatarBadge } from "./ui/avatar-badge.tsx";

interface InviteRsvpPaneProps {
  readonly item: InboxItem;
  readonly rsvpStatus: RsvpStatus;
  readonly onChangeRsvp: (status: RsvpStatus) => void;
  readonly onSettle: (id: string) => void;
  readonly onOpenSnooze: () => void;
  readonly onOpenCalendar: () => void;
}

const PILL_STYLES: Record<RsvpStatus, { readonly label: string; readonly cls: string }> = {
  pending: { label: "Awaiting your response", cls: "bg-accent-soft text-accent-deep" },
  proposed: { label: "Proposed 10:00", cls: "bg-accent-soft text-accent-deep" },
  accepted: { label: "Accepted", cls: "bg-ok-soft text-ok" },
  maybe: { label: "Tentative", cls: "bg-surface-sunk text-ink-secondary" },
  declined: { label: "Declined", cls: "bg-danger-soft text-danger" },
};

const ATTENDEES = [
  { initials: "JV", tint: "e" as const, name: "Joris Verhoeven", role: "Organizer" },
  { initials: "AK", tint: "a" as const, name: "Annelie Kruger", role: undefined },
  { initials: "TM", tint: "c" as const, name: "Thabo Mokoena", role: undefined },
];

function archBlockClass(status: RsvpStatus): string {
  if (status === "proposed" || status === "accepted") {
    return "bg-[var(--ev-work-bg)] text-[var(--ev-work-fg)]";
  }
  if (status === "declined") {
    return "bg-[var(--ev-past-bg)] text-ink-muted line-through opacity-50";
  }
  return "bg-[var(--sheet-canvas)] text-[var(--ev-work-fg)] shadow-[inset_0_0_0_1px_rgba(83,108,196,0.56)]";
}

function RsvpStatusBanner({
  rsvpStatus,
  onReset,
}: {
  readonly rsvpStatus: RsvpStatus;
  readonly onReset: () => void;
}) {
  if (rsvpStatus === "pending") {
    return (
      <div className="mt-4 text-[14.5px] leading-[22px] text-ink-secondary">
        <span className="font-semibold text-danger">Clashes with Dentist · 15 min</span> (Dentist
        runs 11:00 – 11:45 on Personal). Everyone is open at 10:00.
      </div>
    );
  }
  const textByStatus: Record<
    Exclude<RsvpStatus, "pending">,
    { readonly lead: string; readonly leadCls: string; readonly rest: string }
  > = {
    proposed: {
      lead: "Proposed 10:00 – 10:45",
      leadCls: "text-accent-deep",
      rest: " to Joris Verhoeven. Dentist stays private.",
    },
    accepted: {
      lead: "Accepted 10:30 – 11:15.",
      leadCls: "text-ok",
      rest: " Overlaps Dentist on Personal by 15 min.",
    },
    maybe: {
      lead: "Marked as tentative.",
      leadCls: "text-ink",
      rest: " Joris sees you as Maybe while Dentist holds 11:00.",
    },
    declined: {
      lead: "Declined Architecture sync.",
      leadCls: "text-danger",
      rest: " Dentist remains clear at 11:00.",
    },
  };
  const copy = textByStatus[rsvpStatus];
  return (
    <div className="mt-4 text-[14.5px] leading-[22px] text-ink-secondary">
      <span className={`font-semibold ${copy.leadCls}`}>{copy.lead}</span>
      {copy.rest}{" "}
      <button
        type="button"
        onClick={onReset}
        className="ml-1 cursor-pointer font-semibold text-accent-deep hover:underline"
      >
        Undo
      </button>
    </div>
  );
}

function RsvpHorizonStrip({ rsvpStatus }: { readonly rsvpStatus: RsvpStatus }) {
  const archLeft = rsvpStatus === "proposed" ? "left-[25%]" : "left-[37.5%]";
  const showClash = rsvpStatus === "pending" || rsvpStatus === "accepted" || rsvpStatus === "maybe";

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
        {showClash && (
          <div className="pointer-events-none absolute top-[40px] left-[50%] z-[2] h-[2px] w-[6.25%] rounded-full bg-danger" />
        )}
        <div className="pointer-events-none absolute top-0 bottom-5 left-[20%] z-[4] w-[1.5px] bg-accent">
          <span className="absolute -top-[3px] -left-[3px] h-[7px] w-[7px] rounded-full bg-accent" />
          <span className="absolute -bottom-[18px] left-1/2 -translate-x-1/2 text-[11px] font-semibold whitespace-nowrap text-accent-deep tabular-nums">
            09:48
          </span>
        </div>
        <div className="absolute top-1 left-0 z-[2] flex h-8 w-[12.5%] items-center overflow-hidden rounded-[6px] bg-[var(--ev-past-bg)] px-2.5 text-[12px] font-medium text-[var(--ev-past-fg)]">
          Standup
        </div>
        {rsvpStatus === "pending" && (
          <div className="absolute top-[46px] left-[25%] z-[2] flex h-8 w-[18.75%] items-center rounded-[6px] border border-dashed border-accent bg-accent-soft/40 px-2.5 text-[12px] font-semibold text-accent-deep">
            Open 10:00
          </div>
        )}
        <div
          className={`absolute top-1 z-[3] flex h-8 w-[18.75%] items-center overflow-hidden rounded-[6px] px-2.5 text-[12px] font-semibold transition-all duration-200 ${archLeft} ${archBlockClass(rsvpStatus)}`}
        >
          <span className="truncate">Architecture sync</span>
        </div>
        <div className="absolute top-[46px] left-[50%] z-[3] flex h-8 w-[18.75%] items-center overflow-hidden rounded-[6px] bg-[var(--ev-personal-bg)] px-2.5 text-[12px] font-medium text-[var(--ev-personal-fg)]">
          Dentist
        </div>
      </div>
    </div>
  );
}

function AttendeeRows({ userLabel }: { readonly userLabel: string }) {
  return (
    <div>
      <div className="mb-1.5 text-[12px] font-semibold text-ink-muted">Attendees · 4</div>
      {ATTENDEES.map((att) => (
        <div
          key={att.name}
          className="flex items-center justify-between border-b border-hairline py-2.5"
        >
          <div className="flex items-center gap-2.5">
            <AvatarBadge initials={att.initials} tint={att.tint} />
            <span className="text-[13.5px] font-medium text-ink">{att.name}</span>
            {att.role !== undefined && (
              <span className="text-[12px] text-ink-muted">{att.role}</span>
            )}
          </div>
          <span className="text-[12.5px] text-ink-muted">Accepted</span>
        </div>
      ))}
      <div className="flex items-center justify-between py-2.5">
        <div className="flex items-center gap-2.5">
          <AvatarBadge initials="DB" tint="e" />
          <span className="text-[13.5px] font-medium text-ink">Dirk Beukes</span>
          <span className="text-[12px] text-ink-muted">You</span>
        </div>
        <span className="text-[12.5px] font-medium text-accent-deep">{userLabel}</span>
      </div>
    </div>
  );
}

function RsvpActionRow({
  rsvpStatus,
  onChangeRsvp,
  onOpenCalendar,
}: {
  readonly rsvpStatus: RsvpStatus;
  readonly onChangeRsvp: (status: RsvpStatus) => void;
  readonly onOpenCalendar: () => void;
}) {
  return (
    <div className="mb-7 flex flex-wrap items-center gap-2">
      {rsvpStatus === "pending" ? (
        <button
          type="button"
          onClick={() => onChangeRsvp("proposed")}
          className="airdust-press inline-flex h-9 cursor-pointer items-center rounded-[9px] bg-accent px-4 text-[13.5px] font-semibold text-white hover:bg-accent-deep"
        >
          Propose 10:00 – 10:45
        </button>
      ) : (
        <button
          type="button"
          onClick={onOpenCalendar}
          className="airdust-press inline-flex h-9 cursor-pointer items-center rounded-[9px] border border-hairline-strong bg-[var(--sheet-canvas)] px-3.5 text-[13.5px] font-medium text-ink hover:bg-surface-hover"
        >
          View in Calendar
        </button>
      )}
      {(["accepted", "maybe", "declined"] as const).map((choice) => {
        const labelMap = { accepted: "Accept", maybe: "Maybe", declined: "Decline" };
        return (
          <button
            key={choice}
            type="button"
            onClick={() => onChangeRsvp(choice)}
            className={`airdust-press inline-flex h-9 cursor-pointer items-center rounded-[9px] border px-3.5 text-[13.5px] ${
              rsvpStatus === choice
                ? "border-accent bg-accent-soft font-semibold text-accent-deep"
                : "border-hairline-strong bg-[var(--sheet-canvas)] font-medium text-ink hover:bg-surface-hover"
            }`}
          >
            {labelMap[choice]}
          </button>
        );
      })}
    </div>
  );
}

export function InviteRsvpPane({
  item,
  rsvpStatus,
  onChangeRsvp,
  onSettle,
  onOpenSnooze,
  onOpenCalendar,
}: InviteRsvpPaneProps) {
  const pill = PILL_STYLES[rsvpStatus];

  return (
    <main className="airdust-sheet-canvas flex min-w-0 flex-col overflow-hidden rounded-[14px]">
      <header className="flex h-[54px] shrink-0 items-center justify-between border-b border-hairline pr-6 pl-7">
        <span className="text-[12.5px] text-ink-secondary">Work calendar · Tidewell Teams</span>
        <div className="inline-flex items-center gap-1">
          <button
            type="button"
            onClick={() => onSettle(item.id)}
            title="Settle"
            aria-label="Settle"
            className="airdust-press inline-flex h-[30px] w-[30px] cursor-pointer items-center justify-center rounded-[7px] text-ink-secondary hover:bg-surface-hover hover:text-ink"
          >
            <CheckCircle2 size={16} strokeWidth={2} />
          </button>
          <button
            type="button"
            onClick={onOpenSnooze}
            title="Snooze"
            aria-label="Snooze"
            className="airdust-press inline-flex h-[30px] w-[30px] cursor-pointer items-center justify-center rounded-[7px] text-ink-secondary hover:bg-surface-hover hover:text-ink"
          >
            <Clock size={16} strokeWidth={2} />
          </button>
          <button
            type="button"
            onClick={onOpenCalendar}
            title="Open Calendar"
            aria-label="Open Calendar"
            className="airdust-press inline-flex h-[30px] w-[30px] cursor-pointer items-center justify-center rounded-[7px] text-ink-secondary hover:bg-surface-hover hover:text-ink"
          >
            <CalendarDays size={16} strokeWidth={2} />
          </button>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-[740px] flex-col px-10 py-8">
          <div className="flex items-start gap-4">
            <div className="flex h-[52px] w-[48px] shrink-0 flex-col items-center justify-center rounded-[11px] border border-hairline-strong bg-surface-subtle">
              <span className="text-[10px] font-semibold tracking-[0.06em] text-ink-muted uppercase">
                Tue
              </span>
              <span className="text-[21px] leading-tight font-bold tracking-[-0.03em] text-ink tabular-nums">
                15
              </span>
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2.5">
                <h2 className="text-[26px] leading-8 font-semibold tracking-[-0.025em] text-ink">
                  Architecture sync
                </h2>
                <span className={`rounded-full px-2.5 py-0.5 text-[12px] font-medium ${pill.cls}`}>
                  {pill.label}
                </span>
              </div>
              <div className="mt-1 text-[13.5px] text-ink-muted">
                Tuesday, 15 Dec · 10:30 – 11:15 · Teams meeting · Organized by Joris Verhoeven
              </div>
            </div>
          </div>

          <RsvpStatusBanner rsvpStatus={rsvpStatus} onReset={() => onChangeRsvp("pending")} />
          <RsvpHorizonStrip rsvpStatus={rsvpStatus} />
          <RsvpActionRow
            rsvpStatus={rsvpStatus}
            onChangeRsvp={onChangeRsvp}
            onOpenCalendar={onOpenCalendar}
          />

          <p className="mb-7 max-w-[60ch] text-[14.5px] leading-[23px] text-ink-secondary">
            Walking through the cold-start benchmarks and ledger sync latency ahead of Thursday’s
            release. Bring any open edge cases from this morning’s build.
          </p>
          <AttendeeRows userLabel={pill.label} />
        </div>
      </div>
    </main>
  );
}
