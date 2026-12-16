import { Check, CalendarDays, Clock } from "lucide-react";

import { getInviteMetadata, type InviteMetadata } from "../lib/mockCalendarData.ts";
import type { InboxItem, RsvpStatus } from "../lib/workspaceTypes.ts";
import { RsvpHorizonStrip } from "./RsvpHorizonStrip.tsx";
import { ActionButton } from "./ui/action-button.tsx";
import { AvatarBadge } from "./ui/avatar-badge.tsx";
import { IconTooltip } from "./ui/icon-tooltip.tsx";
import { OverlapCue } from "./ui/overlap-cue.tsx";

interface InviteRsvpPaneProps {
  readonly item: InboxItem;
  readonly rsvpStatus: RsvpStatus;
  readonly onChangeRsvp: (status: RsvpStatus) => void;
  readonly onSettle: (id: string) => void;
  readonly onOpenSnooze: () => void;
  readonly onOpenCalendar: () => void;
}

const PILL_STYLES: Record<RsvpStatus, { readonly label: string; readonly cls: string }> = {
  pending: { label: "Awaiting response", cls: "bg-surface-sunk text-ink-secondary" },
  proposed: { label: "Proposed 10:00", cls: "bg-surface-sunk text-ink font-semibold" },
  accepted: { label: "Accepted", cls: "bg-ok-soft text-ok" },
  maybe: { label: "Tentative", cls: "bg-surface-sunk text-ink-secondary" },
  declined: { label: "Declined", cls: "bg-surface-selected text-ink-secondary" },
};

const STATUS_COPY: Record<
  Exclude<RsvpStatus, "pending">,
  { readonly lead: string; readonly leadCls: string; readonly rest: string }
> = {
  proposed: {
    lead: "Proposed 10:00 – 10:45",
    leadCls: "text-ink",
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
    leadCls: "text-ink-secondary",
    rest: " Dentist remains clear at 11:00.",
  },
};

function RsvpStatusBanner({
  rsvpStatus,
  onReset,
}: {
  readonly rsvpStatus: RsvpStatus;
  readonly onReset: () => void;
}) {
  if (rsvpStatus === "pending") {
    return (
      <div className="mt-4 flex flex-wrap items-center gap-2 text-[14px] leading-[22px] text-ink-secondary">
        <OverlapCue label="Overlaps Dentist · 15 min" />
        <span>(Dentist runs 11:00 – 11:45 on Personal). Everyone is open at 10:00.</span>
      </div>
    );
  }
  const copy = STATUS_COPY[rsvpStatus];
  return (
    <div className="mt-4 text-[14px] leading-[22px] text-ink-secondary">
      <span className={`font-semibold ${copy.leadCls}`}>{copy.lead}</span>
      {copy.rest}{" "}
      <button
        type="button"
        onClick={onReset}
        className="ml-1 cursor-pointer font-semibold text-ink underline-offset-2 hover:underline"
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
            <AvatarBadge initials={att.initials} tint={att.tint} avatarUrl={att.avatarUrl} />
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
        <span className="text-[12.5px] font-medium text-ink">{userLabel}</span>
      </div>
    </div>
  );
}

function RsvpActionRow({
  rsvpStatus,
  hasOverlap,
  onChangeRsvp,
  onOpenCalendar,
}: {
  readonly rsvpStatus: RsvpStatus;
  readonly hasOverlap: boolean;
  readonly onChangeRsvp: (status: RsvpStatus) => void;
  readonly onOpenCalendar: () => void;
}) {
  return (
    <div className="mb-7 flex flex-wrap items-center gap-2">
      {hasOverlap && rsvpStatus === "pending" && (
        <ActionButton tone="primary" size="md" onClick={() => onChangeRsvp("proposed")}>
          Propose 10:00 – 10:45
        </ActionButton>
      )}
      {rsvpStatus !== "pending" && (
        <ActionButton tone="secondary" size="md" onClick={onOpenCalendar}>
          View in Calendar
        </ActionButton>
      )}
      {(["accepted", "maybe", "declined"] as const).map((choice) => {
        const labelMap = { accepted: "Accept", maybe: "Maybe", declined: "Decline" };
        return (
          <ActionButton
            key={choice}
            tone={rsvpStatus === choice ? "primary" : "secondary"}
            size="md"
            onClick={() => onChangeRsvp(choice)}
          >
            {labelMap[choice]}
          </ActionButton>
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
  const meta = getInviteMetadata(item, rsvpStatus);

  return (
    <main className="airdust-sheet-canvas flex min-w-0 flex-col overflow-hidden">
      <header className="flex h-[54px] shrink-0 items-center justify-between border-b border-hairline px-6">
        <span className="text-[12.5px] text-ink-secondary">Work calendar · Tidewell Teams</span>
        <div className="inline-flex items-center gap-1">
          <IconTooltip label="Settle">
            <button
              type="button"
              onClick={() => onSettle(item.id)}
              aria-label="Settle"
              className="airdust-press inline-flex h-[30px] w-[30px] cursor-pointer items-center justify-center rounded-[7px] text-ink-secondary hover:bg-surface-hover hover:text-ink"
            >
              <Check size={16} strokeWidth={2} />
            </button>
          </IconTooltip>
          <IconTooltip label="Snooze">
            <button
              type="button"
              onClick={onOpenSnooze}
              aria-label="Snooze"
              className="airdust-press inline-flex h-[30px] w-[30px] cursor-pointer items-center justify-center rounded-[7px] text-ink-secondary hover:bg-surface-hover hover:text-ink"
            >
              <Clock size={16} strokeWidth={1.85} />
            </button>
          </IconTooltip>
          <IconTooltip label="Open Calendar">
            <button
              type="button"
              onClick={onOpenCalendar}
              aria-label="Open Calendar"
              className="airdust-press inline-flex h-[30px] w-[30px] cursor-pointer items-center justify-center rounded-[7px] text-ink-secondary hover:bg-surface-hover hover:text-ink"
            >
              <CalendarDays size={16} strokeWidth={1.85} />
            </button>
          </IconTooltip>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-[740px] flex-col px-10 py-8">
          <div className="flex items-start gap-4">
            <div className="flex h-[52px] w-[48px] shrink-0 flex-col items-center justify-center rounded-[11px] border border-hairline-strong bg-surface-subtle">
              <span className="text-[10px] font-semibold tracking-[0.06em] text-danger uppercase">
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

          {meta.hasOverlap ? (
            <>
              <RsvpStatusBanner rsvpStatus={rsvpStatus} onReset={() => onChangeRsvp("pending")} />
              <RsvpHorizonStrip rsvpStatus={rsvpStatus} />
            </>
          ) : (
            <div className="my-5 border-t border-hairline" />
          )}

          <RsvpActionRow
            rsvpStatus={rsvpStatus}
            hasOverlap={meta.hasOverlap}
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
