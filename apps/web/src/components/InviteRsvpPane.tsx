import { Check, Clock } from "lucide-react";

import type { CalendarAttendeeView } from "@airdust/contracts";

import type { InboxItem, RsvpHorizonView, RsvpStatus } from "../lib/workspaceTypes.ts";
import { RsvpHorizonStrip } from "./RsvpHorizonStrip.tsx";
import { ActionButton } from "./ui/action-button.tsx";
import { AvatarBadge } from "./ui/avatar-badge.tsx";
import { IconTooltip } from "./ui/icon-tooltip.tsx";
import { OverlapCue } from "./ui/overlap-cue.tsx";
import { SourceBrandIcon } from "./ui/source-brand-icon.tsx";

interface InviteRsvpPaneProps {
  readonly item: InboxItem;
  readonly horizon: RsvpHorizonView | null;
  readonly rsvpStatus: RsvpStatus;
  readonly onChangeRsvp: (status: RsvpStatus, proposedSlotLabel?: string) => void;
  readonly onSettle: (id: string) => void;
  readonly onOpenSnooze: () => void;
  readonly onOpenCalendar: () => void;
  readonly onAnswerInCalendar: (eventId: string) => Promise<void>;
}

const PILL_STYLES: Record<RsvpStatus, { readonly label: string; readonly cls: string }> = {
  pending: { label: "Awaiting response", cls: "bg-surface-selected text-ink" },
  proposed: { label: "Proposed new time", cls: "bg-surface-selected text-ink font-semibold" },
  accepted: { label: "Accepted", cls: "bg-ok-soft text-ok" },
  maybe: { label: "Tentative", cls: "bg-[var(--maybe-bg)] text-[var(--maybe-fg)]" },
  declined: { label: "Declined", cls: "bg-danger-soft text-danger" },
};

const TOOLBAR_BTN =
  "airdust-press inline-flex h-[30px] w-[30px] cursor-pointer items-center justify-center rounded-[7px] text-[var(--toolbar-icon)] hover:bg-surface-selected hover:text-ink";

function InviteHeaderBar(props: {
  readonly subtitle: string;
  readonly isTeams: boolean;
  readonly onSettle: () => void;
  readonly onOpenSnooze: () => void;
}) {
  return (
    <header className="flex h-[54px] shrink-0 items-center justify-between border-b border-hairline px-6">
      <span className="inline-flex items-center gap-2 text-[12.5px] text-ink-secondary">
        <SourceBrandIcon kind={props.isTeams ? "teams" : "calendar"} size={15} />
        <span>{props.subtitle}</span>
      </span>
      <div className="inline-flex items-center gap-1">
        <IconTooltip label="Settle">
          <button
            type="button"
            onClick={props.onSettle}
            aria-label="Settle"
            className={TOOLBAR_BTN}
          >
            <Check size={16} strokeWidth={2} />
          </button>
        </IconTooltip>
        <IconTooltip label="Snooze">
          <button
            type="button"
            onClick={props.onOpenSnooze}
            aria-label="Snooze"
            className={TOOLBAR_BTN}
          >
            <Clock size={16} strokeWidth={1.85} />
          </button>
        </IconTooltip>
      </div>
    </header>
  );
}

function InviteAttendeeList({
  attendees,
  userAccount,
  userLabel,
}: {
  readonly attendees: ReadonlyArray<CalendarAttendeeView>;
  readonly userAccount: string;
  readonly userLabel: string;
}) {
  const selfLower = userAccount.toLowerCase();
  const hasSelf = attendees.some((a) => a.role === "You" || a.email.toLowerCase() === selfLower);
  const totalCount = hasSelf ? attendees.length : attendees.length + 1;
  return (
    <div>
      <div className="mb-1.5 text-[12px] font-semibold text-ink-muted">
        Attendees · {String(totalCount)}
      </div>
      {attendees.map((att) => (
        <div
          key={att.email}
          className="flex h-[47px] items-center justify-between border-b border-hairline"
        >
          <div className="flex items-center gap-2.5">
            <AvatarBadge initials={att.initials} tint={att.tint} avatarUrl={att.avatarUrl} />
            <span className="text-[13.5px] font-medium text-ink">{att.name}</span>
            {att.role !== undefined && (
              <span className="text-[12px] text-ink-muted">{att.role}</span>
            )}
          </div>
          <span className="text-[12.5px] text-ink-muted capitalize">{att.responseStatus}</span>
        </div>
      ))}
      {!hasSelf && (
        <div className="flex h-[47px] items-center justify-between">
          <div className="flex items-center gap-2.5">
            <AvatarBadge initials="YO" tint="e" />
            <span className="text-[13.5px] font-medium text-ink">You</span>
            {userAccount.length > 0 && (
              <span className="text-[12px] text-ink-muted">{userAccount}</span>
            )}
          </div>
          <span className="text-[12.5px] font-medium text-ink">{userLabel}</span>
        </div>
      )}
    </div>
  );
}

function InviteHeroBlock(props: {
  readonly item: InboxItem;
  readonly horizon: RsvpHorizonView | null;
  readonly pill: { readonly label: string; readonly cls: string };
}) {
  const { item, horizon, pill } = props;
  const dayLabel = horizon?.dayLabel ?? item.calendarDay ?? "Tue";
  const dayNum = horizon?.dayNum ?? String(item.calendarDayNum ?? 15);
  return (
    <div className="flex items-start gap-4">
      <div className="flex h-[52px] w-[48px] shrink-0 flex-col overflow-hidden rounded-[11px] border border-hairline-strong bg-[var(--sheet-canvas)]">
        <span className="flex h-[17px] w-full items-center justify-center bg-[#ef4444] text-[9.5px] font-bold tracking-[0.06em] text-white uppercase">
          {dayLabel}
        </span>
        <span className="flex flex-1 items-center justify-center text-[21px] leading-none font-bold tracking-[-0.03em] text-ink tabular-nums">
          {dayNum}
        </span>
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2.5">
          <h2 className="text-[26px] leading-8 font-[650] tracking-[-0.025em] text-ink">
            {horizon?.title ?? item.sender}
          </h2>
          <span className={`rounded-full px-2.5 py-0.5 text-[12px] font-medium ${pill.cls}`}>
            {pill.label}
          </span>
        </div>
        <div className="mt-1 text-[13.5px] text-ink-muted">{horizon?.subtitle ?? item.title}</div>
      </div>
    </div>
  );
}

function InviteActionRow(props: {
  readonly suggestedLabel: string | undefined;
  readonly rsvpStatus: RsvpStatus;
  readonly onChangeRsvp: (next: RsvpStatus, proposedSlotLabel?: string) => void;
  readonly onOpenCalendar: () => void;
}) {
  const labels = { accepted: "Accept", maybe: "Maybe", declined: "Decline" } as const;
  const baseBtn =
    "airdust-press inline-flex h-[36px] cursor-pointer items-center justify-center gap-1.5 rounded-[9px] px-3.5 text-[13px] whitespace-nowrap";

  return (
    <div className="mb-7 flex flex-wrap items-center gap-2">
      {props.suggestedLabel !== undefined && props.rsvpStatus === "pending" && (
        <button
          type="button"
          onClick={() => props.onChangeRsvp("proposed", props.suggestedLabel)}
          className={`${baseBtn} bg-accent font-semibold text-accent-fg hover:opacity-92`}
        >
          Propose {props.suggestedLabel}
        </button>
      )}
      {props.rsvpStatus !== "pending" && (
        <button
          type="button"
          onClick={props.onOpenCalendar}
          className={`${baseBtn} border border-hairline-strong bg-[var(--sheet-canvas)] font-medium text-ink hover:bg-surface-hover`}
        >
          View in Calendar
        </button>
      )}
      {(["accepted", "maybe", "declined"] as const).map((choice) => {
        const selected = props.rsvpStatus === choice;
        return (
          <button
            key={choice}
            type="button"
            onClick={() => props.onChangeRsvp(choice)}
            className={`${baseBtn} ${
              selected
                ? "border border-accent bg-surface-selected font-semibold text-ink"
                : "border border-hairline-strong bg-[var(--sheet-canvas)] font-medium text-ink hover:bg-surface-hover"
            }`}
          >
            {labels[choice]}
          </button>
        );
      })}
    </div>
  );
}

/** Live Calendar Invite RSVP canvas backed by `calendar.getHorizon` cross-calendar overlap data. */
export function InviteRsvpPane({
  item,
  horizon,
  rsvpStatus,
  onChangeRsvp,
  onSettle,
  onOpenSnooze,
  onOpenCalendar,
  onAnswerInCalendar,
}: InviteRsvpPaneProps) {
  const basePill = PILL_STYLES[rsvpStatus];
  const pill =
    rsvpStatus === "proposed" && horizon?.proposedSlotLabel !== undefined
      ? { label: `Proposed · ${horizon.proposedSlotLabel}`, cls: basePill.cls }
      : basePill;
  const isTeams = horizon?.rsvpCapability === "teams_native";

  return (
    <main className="airdust-sheet-canvas flex min-w-0 flex-col overflow-hidden">
      <InviteHeaderBar
        subtitle={item.account}
        isTeams={isTeams}
        onSettle={() => onSettle(item.id)}
        onOpenSnooze={onOpenSnooze}
      />
      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-[740px] flex-col px-10 pt-[30px] pb-8">
          <InviteHeroBlock item={item} horizon={horizon} pill={pill} />

          {horizon?.overlapBannerTitle !== undefined && (
            <div className="mt-4 flex flex-wrap items-center gap-2 text-[14px] leading-[22px] text-ink-secondary">
              <OverlapCue label={horizon.overlapBannerTitle} />
              {horizon.overlapBannerDetail !== undefined && (
                <span>{horizon.overlapBannerDetail}</span>
              )}
              {rsvpStatus !== "pending" && (
                <button
                  type="button"
                  onClick={() => onChangeRsvp("pending")}
                  className="ml-1 cursor-pointer font-semibold text-ink underline-offset-2 hover:underline"
                >
                  Undo
                </button>
              )}
            </div>
          )}

          {horizon?.laneBlocks.some((block) => block.isTarget) === true ? (
            <RsvpHorizonStrip horizon={horizon} rsvpStatus={rsvpStatus} />
          ) : (
            <div className="my-5 border-t border-hairline" />
          )}

          {horizon?.rsvpCapability === "calendar_handoff" && (
            <div className="mb-7">
              <ActionButton onClick={() => void onAnswerInCalendar(horizon.eventId)}>
                Answer in Calendar
              </ActionButton>
            </div>
          )}
          {isTeams && (
            <InviteActionRow
              suggestedLabel={horizon.suggestedSlot?.label}
              rsvpStatus={rsvpStatus}
              onChangeRsvp={onChangeRsvp}
              onOpenCalendar={onOpenCalendar}
            />
          )}

          <p className="mb-7 max-w-[60ch] text-[14.5px] leading-[23px] text-ink-secondary">
            {horizon?.description ?? item.snippet}
          </p>
          <InviteAttendeeList
            attendees={horizon?.attendees ?? []}
            userAccount={item.account}
            userLabel={pill.label}
          />
        </div>
      </div>
    </main>
  );
}
