import { CalendarDays, CheckCircle2, Clock } from "lucide-react";

import type { InboxItem, RsvpStatus } from "../lib/workspaceTypes.ts";
import { RsvpHorizonStrip } from "./RsvpHorizonStrip.tsx";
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

interface InviteMetadata {
  readonly dayLabel: string;
  readonly dayNum: string;
  readonly title: string;
  readonly subtitle: string;
  readonly description: string;
  readonly hasClash: boolean;
  readonly attendees: ReadonlyArray<{
    readonly initials: string;
    readonly tint: "a" | "b" | "c" | "d" | "e";
    readonly name: string;
    readonly role?: string;
  }>;
}

const ARCH_INVITE: InviteMetadata = {
  dayLabel: "Tue",
  dayNum: "15",
  title: "Architecture sync",
  subtitle: "Tuesday, 15 Dec · 10:30 – 11:15 · Teams meeting · Organized by Joris Verhoeven",
  description:
    "Walking through the cold-start benchmarks and ledger sync latency ahead of Thursday’s release. Bring any open edge cases from this morning’s build.",
  hasClash: true,
  attendees: [
    { initials: "JV", tint: "e", name: "Joris Verhoeven", role: "Organizer" },
    { initials: "AK", tint: "a", name: "Annelie Kruger" },
    { initials: "TM", tint: "c", name: "Thabo Mokoena" },
  ],
};

function getInviteMetadata(item: InboxItem): InviteMetadata {
  if (item.id === "invite-arch") {
    return ARCH_INVITE;
  }
  return {
    dayLabel: "Wed",
    dayNum: "16",
    title: item.sender,
    subtitle: `Wednesday, 16 Dec · ${item.time.replace("Wed ", "")} – 15:30 · Teams meeting · Organized by Annelie Kruger`,
    description:
      "Quick dry run of the Q4 board deck slides 6 and 9 ahead of Thursday’s board call.",
    hasClash: false,
    attendees: [
      { initials: "AK", tint: "a", name: "Annelie Kruger", role: "Organizer" },
      { initials: "SH", tint: "b", name: "Sanne Hoekstra" },
    ],
  };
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

function AttendeeRows({
  attendees,
  userLabel,
}: {
  readonly attendees: InviteMetadata["attendees"];
  readonly userLabel: string;
}) {
  return (
    <div>
      <div className="mb-1.5 text-[12px] font-semibold text-ink-muted">
        Attendees · {attendees.length + 1}
      </div>
      {attendees.map((att) => (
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
  hasClash,
  onChangeRsvp,
  onOpenCalendar,
}: {
  readonly rsvpStatus: RsvpStatus;
  readonly hasClash: boolean;
  readonly onChangeRsvp: (status: RsvpStatus) => void;
  readonly onOpenCalendar: () => void;
}) {
  return (
    <div className="mb-7 flex flex-wrap items-center gap-2">
      {hasClash && rsvpStatus === "pending" && (
        <button
          type="button"
          onClick={() => onChangeRsvp("proposed")}
          className="airdust-press inline-flex h-9 cursor-pointer items-center rounded-[9px] bg-accent px-4 text-[13.5px] font-semibold text-white hover:bg-accent-deep"
        >
          Propose 10:00 – 10:45
        </button>
      )}
      {rsvpStatus !== "pending" && (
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
  const meta = getInviteMetadata(item);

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
                {meta.dayLabel}
              </span>
              <span className="text-[21px] leading-tight font-bold tracking-[-0.03em] text-ink tabular-nums">
                {meta.dayNum}
              </span>
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2.5">
                <h2 className="text-[26px] leading-8 font-semibold tracking-[-0.025em] text-ink">
                  {meta.title}
                </h2>
                <span className={`rounded-full px-2.5 py-0.5 text-[12px] font-medium ${pill.cls}`}>
                  {pill.label}
                </span>
              </div>
              <div className="mt-1 text-[13.5px] text-ink-muted">{meta.subtitle}</div>
            </div>
          </div>

          {meta.hasClash ? (
            <>
              <RsvpStatusBanner rsvpStatus={rsvpStatus} onReset={() => onChangeRsvp("pending")} />
              <RsvpHorizonStrip rsvpStatus={rsvpStatus} />
            </>
          ) : (
            <div className="my-5 border-t border-hairline" />
          )}

          <RsvpActionRow
            rsvpStatus={rsvpStatus}
            hasClash={meta.hasClash}
            onChangeRsvp={onChangeRsvp}
            onOpenCalendar={onOpenCalendar}
          />

          <p className="mb-7 max-w-[60ch] text-[14.5px] leading-[23px] text-ink-secondary">
            {meta.description}
          </p>
          <AttendeeRows attendees={meta.attendees} userLabel={pill.label} />
        </div>
      </div>
    </main>
  );
}
