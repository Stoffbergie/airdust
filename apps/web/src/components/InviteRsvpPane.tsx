import type { CalendarAttendeeView } from "@airdust/contracts";

import { resolveAccountCalendarColor } from "../lib/calendarColors.ts";
import type {
  AccountSummary,
  InboxItem,
  RsvpHorizonView,
  RsvpStatus,
} from "../lib/workspaceTypes.ts";
import { InboxTriageButtons } from "./InboxTriageButtons.tsx";
import { RsvpHorizonStrip } from "./RsvpHorizonStrip.tsx";
import { ActionButton } from "./ui/action-button.tsx";
import { AvatarBadge } from "./ui/avatar-badge.tsx";
import { ClashLine } from "./ui/clash-line.tsx";
import { JoinCallButton } from "./ui/join-call-button.tsx";
import { SourceBrandIcon } from "./ui/source-brand-icon.tsx";

interface InviteRsvpPaneProps {
  readonly item: InboxItem;
  readonly accounts: ReadonlyArray<AccountSummary>;
  readonly horizon: RsvpHorizonView | null;
  readonly rsvpStatus: RsvpStatus;
  readonly onChangeRsvp: (status: RsvpStatus, proposedSlotLabel?: string) => void;
  readonly onSettle: (id: string) => void;
  readonly onRestoreToInbox: (id: string) => void;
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

function InviteHeaderBar(props: {
  readonly item: InboxItem;
  readonly isTeams: boolean;
  readonly onSettle: (id: string) => void;
  readonly onRestoreToInbox: (id: string) => void;
  readonly onOpenSnooze: () => void;
}) {
  return (
    <header className="flex h-[54px] shrink-0 items-center justify-between border-b border-hairline px-6">
      <span className="inline-flex items-center gap-2 text-[12.5px] text-ink-secondary">
        <SourceBrandIcon kind={props.isTeams ? "teams" : "calendar"} size={15} />
        <span>{props.item.account}</span>
      </span>
      <InboxTriageButtons
        item={props.item}
        onSettle={props.onSettle}
        onRestoreToInbox={props.onRestoreToInbox}
        onOpenSnooze={props.onOpenSnooze}
      />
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
  readonly rsvpStatus: RsvpStatus;
  readonly onChangeRsvp: (next: RsvpStatus, proposedSlotLabel?: string) => void;
  readonly onOpenCalendar: () => void;
}) {
  const labels = { accepted: "Accept", maybe: "Maybe", declined: "Decline" } as const;
  const baseBtn =
    "airdust-press inline-flex h-[36px] cursor-pointer items-center justify-center gap-1.5 rounded-[9px] px-3.5 text-[13px] whitespace-nowrap";

  return (
    <div className="mb-7 flex flex-wrap items-center gap-2">
      {props.rsvpStatus !== "pending" && (
        <button
          type="button"
          onClick={props.onOpenCalendar}
          className={`${baseBtn} border border-hairline-strong bg-[var(--sheet-canvas)] font-medium text-ink hover:bg-surface-hover`}
        >
          View in Calendar
        </button>
      )}
      {props.rsvpStatus !== "pending" && (
        <button
          type="button"
          onClick={() => props.onChangeRsvp("pending")}
          className={`${baseBtn} border border-hairline-strong bg-[var(--sheet-canvas)] font-medium text-ink hover:bg-surface-hover`}
        >
          Undo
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

/** Only sample events can be answered here. A real one is answered in Calendar. */
function findWayOut(
  horizon: RsvpHorizonView,
  rsvpStatus: RsvpStatus,
  onChangeRsvp: InviteRsvpPaneProps["onChangeRsvp"],
) {
  const slot = horizon.suggestedSlot?.label;
  if (horizon.rsvpCapability !== "teams_native" || rsvpStatus !== "pending") return undefined;
  if (slot === undefined) return undefined;
  return { label: `Propose ${slot}`, onClick: () => onChangeRsvp("proposed", slot) };
}

/** Live Calendar Invite RSVP canvas backed by `calendar.getHorizon` cross-calendar overlap data. */
export function InviteRsvpPane({
  item,
  accounts,
  horizon,
  rsvpStatus,
  onChangeRsvp,
  onSettle,
  onRestoreToInbox,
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
        item={item}
        isTeams={isTeams}
        onSettle={onSettle}
        onRestoreToInbox={onRestoreToInbox}
        onOpenSnooze={onOpenSnooze}
      />
      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-[740px] flex-col px-10 pt-[30px] pb-8">
          <InviteHeroBlock item={item} horizon={horizon} pill={pill} />

          {horizon?.clash !== undefined && (
            <div className="mt-4">
              <ClashLine
                color={resolveAccountCalendarColor(
                  accounts.find((account) => account.id === horizon.clash?.accountId),
                  horizon.clash.accountId,
                  horizon.clash.calendarTone,
                )}
                label="Runs into"
                name={horizon.clash.title}
                detail={`by ${String(horizon.clash.minutes)} min`}
                wayOut={findWayOut(horizon, rsvpStatus, onChangeRsvp)}
              />
              {!isTeams && horizon.suggestedSlot !== undefined && (
                <p className="text-[14.5px] text-ink-muted">
                  You are free {horizon.suggestedSlot.label}
                </p>
              )}
            </div>
          )}

          {horizon?.laneBlocks.some((block) => block.isTarget) === true ? (
            <RsvpHorizonStrip horizon={horizon} rsvpStatus={rsvpStatus} />
          ) : (
            <div className="my-5 border-t border-hairline" />
          )}

          <div className="mb-7 flex flex-wrap items-center gap-2 empty:hidden">
            {horizon?.rsvpCapability === "calendar_handoff" && (
              <ActionButton onClick={() => void onAnswerInCalendar(horizon.eventId)}>
                Answer in Calendar
              </ActionButton>
            )}
            {horizon?.joinUrl !== undefined && <JoinCallButton joinUrl={horizon.joinUrl} />}
          </div>
          {isTeams && (
            <InviteActionRow
              rsvpStatus={rsvpStatus}
              onChangeRsvp={onChangeRsvp}
              onOpenCalendar={onOpenCalendar}
            />
          )}

          <p className="mb-7 max-w-[60ch] text-[14.5px] leading-[23px] [overflow-wrap:anywhere] whitespace-pre-wrap text-ink-secondary">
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
