import { MOCK_TODAY_DAY } from "../lib/mockCalendarData.ts";
import type { CalendarEventItem, RsvpStatus } from "../lib/workspaceTypes.ts";
import { ActionButton } from "./ui/action-button.tsx";
import { HoverPeekCard } from "./ui/hover-peek-card.tsx";
import { OverlapCue } from "./ui/overlap-cue.tsx";

interface CalendarDayGridProps {
  readonly selectedDay: number;
  readonly dayEvents: ReadonlyArray<CalendarEventItem>;
  readonly rsvpById: Readonly<Record<string, RsvpStatus>>;
  readonly archRsvp: RsvpStatus;
  readonly onProposeArch: () => void;
  readonly onOpenEventModal: (eventId: string) => void;
}

const HOURS = [8, 9, 10, 11, 12, 13, 14, 15, 16, 17];
const HOUR_HEIGHT = 80;

function eventToneClass(ev: CalendarEventItem, rsvp: RsvpStatus | undefined): string {
  if (ev.inviteId !== undefined) {
    if (rsvp === "declined") {
      return "bg-[var(--ev-past-bg)] text-ink-muted line-through opacity-55";
    }
    if (rsvp === "accepted" || rsvp === "proposed") {
      return "bg-[var(--ev-work-bg)] text-[var(--ev-work-fg)]";
    }
    return "border border-dashed border-[var(--ev-pending-border)] bg-[var(--sheet-canvas)] text-[var(--ev-work-fg)]";
  }
  if (ev.past) {
    return "bg-[var(--ev-past-bg)] text-[var(--ev-past-fg)]";
  }
  if (ev.calendarId === "personal") {
    return "bg-[var(--ev-personal-bg)] text-[var(--ev-personal-fg)]";
  }
  if (ev.calendarId === "work") {
    return "bg-[var(--ev-work-bg)] text-[var(--ev-work-fg)]";
  }
  return "bg-[var(--ev-teams-bg)] text-[var(--ev-teams-fg)]";
}

function eventDotColor(ev: CalendarEventItem): string {
  if (ev.past) {
    return "var(--ink-faint)";
  }
  if (ev.calendarId === "personal") {
    return "var(--ev-personal-dot)";
  }
  if (ev.calendarId === "work") {
    return "var(--ev-work-dot)";
  }
  return "var(--ev-teams-dot)";
}

function eventColumnStyle(ev: CalendarEventItem, archRsvp: RsvpStatus) {
  if (ev.conflictColumn === undefined || archRsvp === "proposed" || archRsvp === "declined") {
    return { left: "0px", right: "0px" };
  }
  if (ev.conflictColumn === 0) {
    return { left: "0px", width: "calc(50% - 2px)" };
  }
  return { left: "calc(50% + 2px)", width: "calc(50% - 2px)" };
}

function CalendarEventBlock({
  ev,
  rsvp,
  archRsvp,
  onClick,
  onPropose,
}: {
  readonly ev: CalendarEventItem;
  readonly rsvp: RsvpStatus | undefined;
  readonly archRsvp: RsvpStatus;
  readonly onClick: () => void;
  readonly onPropose: () => void;
}) {
  const startHour = ev.id === "ev-arch" && rsvp === "proposed" ? 10 : ev.startHour;
  const topPx = (startHour - 8) * HOUR_HEIGHT;
  const heightPx = (ev.durationMinutes / 60) * HOUR_HEIGHT - 2;
  const isCompact = ev.durationMinutes <= 30;
  const timeText = ev.id === "ev-arch" && rsvp === "proposed" ? "10:00 – 10:45" : ev.timeRange;
  const hasOverlap = ev.id === "ev-arch" && rsvp === "pending";

  const trigger = (
    <button
      type="button"
      onClick={onClick}
      style={{
        top: `${String(topPx)}px`,
        height: `${String(heightPx)}px`,
        ...eventColumnStyle(ev, archRsvp),
      }}
      className={`absolute cursor-pointer overflow-hidden rounded-[7px] px-2.5 py-1.5 text-left transition-all duration-150 hover:brightness-[0.97] ${eventToneClass(
        ev,
        rsvp,
      )} ${isCompact ? "flex items-center justify-between gap-3" : "flex flex-col justify-start gap-0.5"}`}
    >
      <div
        className={`flex items-center justify-between gap-2 ${isCompact ? "min-w-0" : "w-full"}`}
      >
        <span className="inline-flex min-w-0 items-center gap-1.5">
          <span
            className="h-1.5 w-1.5 shrink-0 rounded-full"
            style={{ background: eventDotColor(ev) }}
            aria-hidden="true"
          />
          <span className="truncate text-[13px] leading-[17px] font-semibold tracking-[-0.01em]">
            {ev.title}
          </span>
        </span>
        {hasOverlap && <OverlapCue label="15 min" compact />}
        {ev.id === "ev-arch" && rsvp === "proposed" && (
          <span className="shrink-0 text-[10.5px] font-semibold">Proposed 10:00</span>
        )}
      </div>
      <span
        className={`pl-3 text-[11.5px] leading-4 tabular-nums opacity-85 ${isCompact ? "shrink-0 whitespace-nowrap" : "truncate"}`}
      >
        {timeText} · {ev.detail}
      </span>
    </button>
  );

  return (
    <HoverPeekCard
      trigger={trigger}
      content={
        <div className="flex flex-col gap-2.5">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-[13.5px] font-semibold text-ink">{ev.title}</div>
              <div className="mt-0.5 text-[12px] text-ink-muted tabular-nums">
                {String(ev.dayOfMonth)} Dec · {timeText}
              </div>
            </div>
            {hasOverlap && (
              <span className="shrink-0 rounded-[5px] bg-overlap-soft px-1.5 py-0.5 text-[11px] font-semibold text-overlap">
                15 min overlap
              </span>
            )}
          </div>
          <p className="text-[12.5px] leading-[1.45] text-ink-secondary">
            {hasOverlap
              ? "Overlaps Dentist (11:00 – 11:45). Next open slot for all attendees is 10:00 – 10:45."
              : `${ev.detail} · Synced locally from Apple Calendar.`}
          </p>
          <div className="flex items-center justify-between border-t border-hairline pt-2">
            <div className="inline-flex items-center gap-1.5">
              {hasOverlap && (
                <ActionButton tone="primary" size="sm" onClick={onPropose}>
                  Propose 10:00
                </ActionButton>
              )}
              <ActionButton tone="secondary" size="sm" onClick={onClick}>
                Details
              </ActionButton>
            </div>
            <span className="text-[11px] text-ink-muted">Click for RSVP</span>
          </div>
        </div>
      }
    />
  );
}

export function CalendarDayGrid({
  selectedDay,
  dayEvents,
  rsvpById,
  archRsvp,
  onProposeArch,
  onOpenEventModal,
}: CalendarDayGridProps) {
  return (
    <div className="flex-1 overflow-y-auto px-8 pt-6 pb-8">
      <div className="relative mx-auto h-[724px] max-w-[720px]">
        {HOURS.map((hour) => (
          <div
            key={hour}
            className={`grid grid-cols-[56px_1fr] items-start ${hour === 17 ? "h-px" : "h-[80px]"}`}
          >
            <span className="-translate-y-[7px] pr-3.5 text-right text-[11px] text-ink-muted tabular-nums">
              {String(hour).padStart(2, "0")}:00
            </span>
            <div className="h-full border-t border-hairline" />
          </div>
        ))}

        {selectedDay === MOCK_TODAY_DAY && (
          <div className="pointer-events-none absolute top-[144px] right-2 left-0 z-[5] flex -translate-y-1/2 items-center">
            <span className="mr-[11px] w-[42px] text-right text-[11px] font-semibold text-[var(--now-line-text)] tabular-nums">
              09:48
            </span>
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--now-line)]" />
            <span className="h-px flex-1 bg-[var(--now-line)]" />
          </div>
        )}

        <div className="absolute inset-y-0 right-2 left-[60px]">
          {dayEvents.map((ev) => (
            <CalendarEventBlock
              key={ev.id}
              ev={ev}
              rsvp={ev.inviteId !== undefined ? rsvpById[ev.inviteId] : undefined}
              archRsvp={archRsvp}
              onPropose={onProposeArch}
              onClick={() => onOpenEventModal(ev.id)}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
