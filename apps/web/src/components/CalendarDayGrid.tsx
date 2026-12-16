import { Video } from "lucide-react";

import { formatLocalGmtOffset, getCalendarMonthMeta } from "../lib/calendarDates.ts";
import type { CalendarEventItem, RsvpStatus } from "../lib/workspaceTypes.ts";
import { ActionButton } from "./ui/action-button.tsx";
import { HoverPeekCard } from "./ui/hover-peek-card.tsx";

interface CalendarDayGridProps {
  readonly nowMs: number;
  readonly todayDayOfMonth: number;
  readonly selectedDay: number;
  readonly dayEvents: ReadonlyArray<CalendarEventItem>;
  readonly rsvpById: Readonly<Record<string, RsvpStatus>>;
  readonly onProposeEvent: (inviteId: string) => void;
  readonly onOpenEventModal: (eventId: string) => void;
}

const HOUR_HEIGHT = 84;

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

function CalendarEventBlock({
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
  const topPx = Math.max(0, (ev.startHour - startHourBase) * HOUR_HEIGHT);
  const heightPx = Math.max(20, (ev.durationMinutes / 60) * HOUR_HEIGHT - 2);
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

/**
 * Day timeline grid matching Doop `06` geometry (84px/hr, GMT/all-day strip, dashed half-hour
 * rules, 1px tinted event borders, and filled red now-pill).
 */
export function CalendarDayGrid({
  nowMs,
  todayDayOfMonth,
  selectedDay,
  dayEvents,
  rsvpById,
  onProposeEvent,
  onOpenEventModal,
}: CalendarDayGridProps) {
  const meta = getCalendarMonthMeta(nowMs);
  const minEvHour = dayEvents.reduce((min, ev) => Math.min(min, Math.floor(ev.startHour)), 8);
  const maxEvHour = dayEvents.reduce(
    (max, ev) => Math.max(max, Math.ceil(ev.startHour + ev.durationMinutes / 60)),
    17,
  );
  const startHour = Math.max(0, Math.min(8, minEvHour));
  const endHour = Math.min(23, Math.max(17, maxEvHour));
  const hours = Array.from({ length: endHour - startHour + 1 }, (_, i) => startHour + i);
  const totalHeight = (endHour - startHour) * HOUR_HEIGHT + 4;
  const nowTopPx = (meta.nowHour - startHour) * HOUR_HEIGHT;
  const showNowLine =
    selectedDay === todayDayOfMonth && meta.nowHour >= startHour && meta.nowHour <= endHour;

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <div className="grid shrink-0 grid-cols-[62px_1fr] items-center border-b border-hairline px-6 py-2 text-[11px] text-ink-muted">
        <span className="pr-3 text-right tabular-nums">{formatLocalGmtOffset()}</span>
        <span className="pl-2">No all-day events</span>
      </div>
      <div className="flex-1 overflow-y-auto px-6 pt-3 pb-8">
        <div
          className="relative mx-auto max-w-[740px]"
          style={{ height: `${String(totalHeight)}px` }}
        >
          {hours.map((hour) => (
            <div
              key={hour}
              className="grid grid-cols-[62px_1fr] items-start"
              style={{ height: hour === endHour ? "1px" : `${String(HOUR_HEIGHT)}px` }}
            >
              <span className="-translate-y-[7px] pr-3 text-right text-[11px] text-ink-muted tabular-nums">
                {String(hour).padStart(2, "0")}:00
              </span>
              <div className="relative h-full border-t border-[var(--cal-grid)]">
                {hour < endHour && (
                  <div className="pointer-events-none absolute inset-x-0 top-1/2 border-t border-dashed border-[var(--cal-grid)] opacity-60" />
                )}
              </div>
            </div>
          ))}

          {showNowLine && (
            <div
              style={{ top: `${String(nowTopPx)}px` }}
              className="pointer-events-none absolute right-0 left-0 z-[5] flex -translate-y-1/2 items-center"
            >
              <span className="mr-2 ml-auto inline-flex h-[18px] w-[46px] shrink-0 items-center justify-center rounded-full bg-[var(--now-pill)] text-[10px] font-bold text-[var(--now-line-text)] tabular-nums">
                {meta.nowLabel}
              </span>
              <span className="h-[2px] flex-1 bg-[var(--now-line)]" />
            </div>
          )}

          <div className="absolute inset-y-0 right-0 left-[66px]">
            {dayEvents.map((ev) => (
              <CalendarEventBlock
                key={`${ev.id}-${String(ev.dayOfMonth)}-${String(ev.startHour)}`}
                ev={ev}
                startHourBase={startHour}
                monthShort={meta.monthShort}
                rsvp={ev.inviteId !== undefined ? rsvpById[ev.inviteId] : undefined}
                onPropose={() => {
                  if (ev.inviteId !== undefined) {
                    onProposeEvent(ev.inviteId);
                  }
                }}
                onClick={() => onOpenEventModal(ev.id)}
              />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
