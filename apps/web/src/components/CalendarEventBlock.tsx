import { Video } from "lucide-react";

import { calendarEventCardStyle } from "../lib/calendarColors.ts";
import type { CalendarEventItem, RsvpStatus } from "../lib/workspaceTypes.ts";

export const CALENDAR_HOUR_HEIGHT = 84;
export const CALENDAR_WEEK_HOUR_HEIGHT = 60;

function eventColumnStyle(ev: CalendarEventItem) {
  const cols = Math.max(1, ev.conflictColumns);
  if (cols === 1) return { left: "2px", right: "2px" };
  const widthPct = 100 / cols;
  const leftPct = ev.conflictColumn * widthPct;
  return {
    left: `calc(${String(leftPct)}% + ${ev.conflictColumn === 0 ? "2px" : "3px"})`,
    width: `calc(${String(widthPct)}% - 4px)`,
  };
}

function resolveEventStateClass(isDeclined: boolean, past: boolean): string {
  if (isDeclined) return "line-through opacity-55";
  if (past) return "opacity-75";
  return "";
}

function resolveEventTimeParts(ev: CalendarEventItem, isProposed: boolean) {
  const timeText =
    isProposed && ev.proposedSlotLabel !== undefined ? ev.proposedSlotLabel : ev.timeRange;
  const startOnly = timeText.split("–")[0]?.trim() ?? timeText;
  return { timeText, startOnly };
}

function computeEventBlockState(
  ev: CalendarEventItem,
  rsvp: RsvpStatus | undefined,
  options: {
    readonly startHourBase: number;
    readonly hourHeight: number;
    readonly compact: boolean;
  },
) {
  const hasInvite = ev.inviteId !== undefined;
  const isDeclined = hasInvite && rsvp === "declined";
  const isPending = hasInvite && (rsvp === undefined || rsvp === "pending");
  const isProposed = hasInvite && rsvp === "proposed";
  const topPx = Math.max(0, (ev.startHour - options.startHourBase) * options.hourHeight);
  const minHeight = options.compact ? 18 : 22;
  const heightPx = Math.max(minHeight, (ev.durationMinutes / 60) * options.hourHeight - 2);
  const isShort = ev.durationMinutes <= 30 || heightPx < 34;
  const { timeText, startOnly } = resolveEventTimeParts(ev, isProposed);
  return {
    isDeclined,
    isPending,
    isProposed,
    topPx,
    heightPx,
    isShort,
    timeText,
    startOnly,
    borderClass: isPending ? "border-[1.5px] border-dashed" : "border",
    stateClass: resolveEventStateClass(isDeclined, ev.past),
    paddingClass: options.compact ? "px-1.5 py-1" : "px-2.5 py-1.5",
    layoutClass: isShort
      ? "flex items-center justify-between gap-1.5"
      : "flex flex-col justify-start gap-0.5",
  };
}

function EventStatusLeading({
  colorHex,
  isPending,
  isDeclined,
}: {
  readonly colorHex: string;
  readonly isPending: boolean;
  readonly isDeclined: boolean;
}) {
  const dotColor = isDeclined ? "var(--ev-past-dot)" : colorHex;
  if (isPending) {
    return (
      <span
        className="h-[7px] w-[7px] shrink-0 rounded-full border-[1.5px]"
        style={{ borderColor: dotColor }}
        aria-hidden="true"
      />
    );
  }
  return (
    <span
      className="h-[6px] w-[6px] shrink-0 rounded-full"
      style={{ background: dotColor }}
      aria-hidden="true"
    />
  );
}

function EventStatusTrailing({
  ev,
  isPending,
  isProposed,
  compact,
}: {
  readonly ev: CalendarEventItem;
  readonly isPending: boolean;
  readonly isProposed: boolean;
  readonly compact: boolean;
}) {
  if (compact) return null;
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

/**
 * Positioned calendar event block colored by its calendar account, opening the right drawer on
 * click.
 */
export function CalendarEventBlock({
  ev,
  calendarColor,
  startHourBase,
  hourHeight = CALENDAR_HOUR_HEIGHT,
  compact = false,
  rsvp,
  onClick,
}: {
  readonly ev: CalendarEventItem;
  readonly calendarColor: string;
  readonly startHourBase: number;
  readonly hourHeight?: number | undefined;
  readonly compact?: boolean | undefined;
  readonly rsvp: RsvpStatus | undefined;
  readonly onClick: () => void;
}) {
  const st = computeEventBlockState(ev, rsvp, { startHourBase, hourHeight, compact });
  const cardStyle = calendarEventCardStyle(calendarColor, {
    past: ev.past,
    pending: st.isPending,
    declined: st.isDeclined,
  });

  return (
    <button
      type="button"
      onClick={onClick}
      title={`${ev.title} (${st.timeText})`}
      style={{
        top: `${String(st.topPx)}px`,
        height: `${String(st.heightPx)}px`,
        ...eventColumnStyle(ev),
        ...cardStyle,
      }}
      className={`absolute cursor-pointer overflow-hidden rounded-[7px] text-left transition-all duration-150 hover:brightness-[0.96] ${st.borderClass} ${st.stateClass} ${st.paddingClass} ${st.layoutClass}`}
    >
      <div
        className={`flex items-center justify-between gap-1.5 ${st.isShort ? "min-w-0" : "w-full"}`}
      >
        <span className="inline-flex min-w-0 items-center gap-1.5">
          <EventStatusLeading
            colorHex={calendarColor}
            isPending={st.isPending}
            isDeclined={st.isDeclined}
          />
          {!compact && (
            <span className="shrink-0 text-[11.5px] font-medium tabular-nums opacity-75">
              {st.startOnly}
            </span>
          )}
          <span
            className={`truncate font-semibold tracking-[-0.01em] ${
              compact ? "text-[11.5px] leading-[14px]" : "text-[13px] leading-[17px]"
            }`}
          >
            {ev.title}
          </span>
        </span>
        <EventStatusTrailing
          ev={ev}
          isPending={st.isPending}
          isProposed={st.isProposed}
          compact={compact}
        />
      </div>
      {!st.isShort && (
        <span
          className={`truncate opacity-75 ${
            compact
              ? "pl-3 text-[10.5px] leading-3.5 tabular-nums"
              : "pl-3.5 text-[11.5px] leading-4"
          }`}
        >
          {compact ? st.startOnly : ev.detail}
        </span>
      )}
    </button>
  );
}
