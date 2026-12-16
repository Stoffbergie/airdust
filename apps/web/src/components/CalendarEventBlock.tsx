import { Video } from "lucide-react";

import type { CalendarEventItem, RsvpStatus } from "../lib/workspaceTypes.ts";
import { ActionButton } from "./ui/action-button.tsx";
import { HoverPeekCard } from "./ui/hover-peek-card.tsx";

export const CALENDAR_HOUR_HEIGHT = 84;

function eventToneClass(ev: CalendarEventItem, rsvp: RsvpStatus | undefined): string {
  if (ev.inviteId !== undefined) {
    if (rsvp === "declined") {
      return "border border-[var(--ev-past-border)] bg-[var(--ev-past-bg)] text-ink-muted line-through opacity-55";
    }
    if (rsvp === "accepted" || rsvp === "proposed") {
      return "border border-[var(--ev-work-border)] bg-[var(--ev-work-bg)] text-[var(--ev-work-fg)]";
    }
    return "border-[1.5px] border-dashed border-[var(--ev-pending-border)] bg-[var(--sheet-canvas)] text-[var(--ev-work-fg)]";
  }
  if (ev.past) {
    return "border border-[var(--ev-past-border)] bg-[var(--ev-past-bg)] text-[var(--ev-past-fg)]";
  }
  if (ev.calendarId === "personal") {
    return "border border-[var(--ev-personal-border)] bg-[var(--ev-personal-bg)] text-[var(--ev-personal-fg)]";
  }
  if (ev.calendarId === "work") {
    return "border border-[var(--ev-work-border)] bg-[var(--ev-work-bg)] text-[var(--ev-work-fg)]";
  }
  return "border border-[var(--ev-teams-border)] bg-[var(--ev-teams-bg)] text-[var(--ev-teams-fg)]";
}

function eventDotColor(ev: CalendarEventItem): string {
  if (ev.past) return "var(--ev-past-dot)";
  if (ev.calendarId === "personal") return "var(--ev-personal-dot)";
  if (ev.calendarId === "work") return "var(--ev-work-dot)";
  return "var(--ev-teams-dot)";
}

function eventColumnStyle(ev: CalendarEventItem) {
  const cols = Math.max(1, ev.conflictColumns);
  if (cols === 1) return { left: "0px", right: "0px" };
  const widthPct = 100 / cols;
  const leftPct = ev.conflictColumn * widthPct;
  return {
    left: `calc(${String(leftPct)}% + ${ev.conflictColumn === 0 ? "0px" : "3px"})`,
    width: `calc(${String(widthPct)}% - 3px)`,
  };
}

function CalendarEventPeekBody(props: {
  readonly ev: CalendarEventItem;
  readonly monthShort: string;
  readonly timeText: string;
  readonly hasOverlap: boolean;
  readonly onPropose: () => void;
  readonly onClick: () => void;
}) {
  const { ev, monthShort, timeText, hasOverlap } = props;
  const calFooter =
    ev.owningAccounts.length > 1
      ? `Merged (${String(ev.owningAccounts.length)} calendars)`
      : ev.calendarLabel;
  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="text-[13.5px] font-semibold text-ink">{ev.title}</div>
          <div className="mt-0.5 text-[12px] text-ink-muted tabular-nums">
            {String(ev.dayOfMonth)} {monthShort} · {timeText} · {ev.calendarLabel}
          </div>
        </div>
        {hasOverlap && (
          <span className="shrink-0 rounded-[5px] bg-overlap-soft px-1.5 py-0.5 text-[11px] font-semibold text-overlap">
            Conflict
          </span>
        )}
      </div>
      <p className="text-[12.5px] leading-[1.45] text-ink-secondary">
        {ev.overlapSummary ?? ev.description ?? ev.detail}
      </p>
      <div className="flex items-center justify-between border-t border-hairline pt-2">
        <div className="inline-flex items-center gap-1.5">
          {hasOverlap && ev.inviteId !== undefined && (
            <ActionButton tone="primary" size="sm" onClick={props.onPropose}>
              Propose open slot
            </ActionButton>
          )}
          <ActionButton tone="secondary" size="sm" onClick={props.onClick}>
            Details
          </ActionButton>
        </div>
        <span className="text-[11px] text-ink-muted">{calFooter}</span>
      </div>
    </div>
  );
}

function EventStatusLeading({
  ev,
  isPending,
}: {
  readonly ev: CalendarEventItem;
  readonly isPending: boolean;
}) {
  const color = eventDotColor(ev);
  if (isPending) {
    return (
      <span
        className="h-[7px] w-[7px] shrink-0 rounded-full border-[1.5px]"
        style={{ borderColor: color }}
        aria-hidden="true"
      />
    );
  }
  return (
    <span
      className="h-[6px] w-[6px] shrink-0 rounded-full"
      style={{ background: color }}
      aria-hidden="true"
    />
  );
}

function EventStatusTrailing({
  ev,
  isPending,
  isProposed,
}: {
  readonly ev: CalendarEventItem;
  readonly isPending: boolean;
  readonly isProposed: boolean;
}) {
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5">
      {ev.joinUrl !== undefined && !isPending && (
        <Video size={12} strokeWidth={2} className="opacity-65" aria-hidden="true" />
      )}
      {isPending && <span className="text-[11px] font-semibold opacity-80">Pending</span>}
      {isProposed && <span className="text-[11px] font-semibold">Proposed</span>}
    </span>
  );
}

/** Positioned calendar event card with hover-peek details inside the day timeline grid. */
export function CalendarEventBlock({
  ev,
  startHourBase,
  monthShort,
  rsvp,
  onClick,
  onPropose,
}: {
  readonly ev: CalendarEventItem;
  readonly startHourBase: number;
  readonly monthShort: string;
  readonly rsvp: RsvpStatus | undefined;
  readonly onClick: () => void;
  readonly onPropose: () => void;
}) {
  const isPending = ev.inviteId !== undefined && (rsvp === undefined || rsvp === "pending");
  const isProposed = ev.inviteId !== undefined && rsvp === "proposed";
  const topPx = Math.max(0, (ev.startHour - startHourBase) * CALENDAR_HOUR_HEIGHT);
  const heightPx = Math.max(20, (ev.durationMinutes / 60) * CALENDAR_HOUR_HEIGHT - 2);
  const isCompact = ev.durationMinutes <= 30;
  const timeText =
    isProposed && ev.proposedSlotLabel !== undefined ? ev.proposedSlotLabel : ev.timeRange;
  const startOnly = timeText.split("–")[0]?.trim() ?? timeText;
  const hasOverlap = ev.overlapSummary !== undefined && rsvp !== "declined" && rsvp !== "proposed";

  const trigger = (
    <button
      type="button"
      onClick={onClick}
      style={{
        top: `${String(topPx)}px`,
        height: `${String(heightPx)}px`,
        ...eventColumnStyle(ev),
      }}
      className={`absolute cursor-pointer overflow-hidden rounded-[8px] px-2.5 py-1.5 text-left transition-all duration-150 hover:brightness-[0.97] ${eventToneClass(
        ev,
        rsvp,
      )} ${isCompact ? "flex items-center justify-between gap-2" : "flex flex-col justify-start gap-0.5"}`}
    >
      <div
        className={`flex items-center justify-between gap-2 ${isCompact ? "min-w-0" : "w-full"}`}
      >
        <span className="inline-flex min-w-0 items-center gap-1.5">
          <EventStatusLeading ev={ev} isPending={isPending} />
          <span className="shrink-0 text-[11.5px] font-medium tabular-nums opacity-75">
            {startOnly}
          </span>
          <span className="truncate text-[13px] leading-[17px] font-semibold tracking-[-0.01em]">
            {ev.title}
          </span>
        </span>
        <EventStatusTrailing ev={ev} isPending={isPending} isProposed={isProposed} />
      </div>
      {!isCompact && (
        <span className="truncate pl-3.5 text-[11.5px] leading-4 opacity-80">{ev.detail}</span>
      )}
    </button>
  );

  return (
    <HoverPeekCard
      trigger={trigger}
      content={
        <CalendarEventPeekBody
          ev={ev}
          monthShort={monthShort}
          timeText={timeText}
          hasOverlap={hasOverlap}
          onPropose={onPropose}
          onClick={onClick}
        />
      }
    />
  );
}
