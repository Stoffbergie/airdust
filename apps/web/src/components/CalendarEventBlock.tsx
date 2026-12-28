import { Clock, MapPin, Users, Video } from "lucide-react";

import { isAttended } from "@airdust/shared/calendarLayout";
import { findVideoCallUrl } from "@airdust/shared/calendarLinks";

import { calendarEventCardStyle, isTentative, tintEvent } from "../lib/calendarColors.ts";
import { openCallLobby } from "../lib/callLobby.ts";
import { useEventRefusal, useSavingStep } from "../lib/event/eventChanges.ts";
import { type EventKind, findEventKind } from "../lib/event/eventKind.ts";
import type { BlockGrip } from "../lib/event/useOpenEventDrag.ts";
import type { CalendarEventItem } from "../lib/workspaceTypes.ts";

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

function resolveEventStateClass(attended: boolean, past: boolean): string {
  if (!attended) return "line-through opacity-55";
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
  options: {
    readonly hourHeight: number;
    readonly compact: boolean;
  },
) {
  const attended = isAttended(ev);
  const isPending = isTentative(ev);
  const isProposed = ev.rsvpStatus === "proposed";
  const topPx = Math.max(0, ev.startHour * options.hourHeight);
  const minHeight = options.compact ? 14 : 19;
  const heightPx = Math.max(minHeight, (ev.durationMinutes / 60) * options.hourHeight - 2);
  const isShort = ev.durationMinutes <= 30 || heightPx < 34;
  const verticalPadding = options.compact ? "py-[5px]" : "py-[7px]";
  const { timeText, startOnly } = resolveEventTimeParts(ev, isProposed);
  return {
    attended,
    isPending,
    isProposed,
    topPx,
    heightPx,
    isShort,
    timeText,
    startOnly,
    stateClass: resolveEventStateClass(attended, ev.past),
    paddingClass: `${options.compact ? "px-[7px]" : "px-[11px]"} ${isShort ? "" : verticalPadding}`,
    layoutClass: isShort
      ? "flex items-center justify-between gap-1.5"
      : "flex flex-col justify-start gap-0.5",
  };
}

function EventStatusTrailing({
  ev,
  isPending,
  isProposed,
  hasCall,
  compact,
}: {
  readonly ev: CalendarEventItem;
  readonly isPending: boolean;
  readonly isProposed: boolean;
  readonly hasCall: boolean;
  readonly compact: boolean;
}) {
  if (compact) return null;
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5">
      {isPending && (
        <span
          className={`text-[11px] font-semibold ${hasCall ? "@min-[120px]:@max-[200px]:hidden" : ""}`}
        >
          {ev.rsvpStatus === "maybe" ? "Maybe" : "Pending"}
        </span>
      )}
      {isProposed && <span className="text-[11px] font-semibold">Proposed</span>}
      {hasCall && (
        <Video size={12} strokeWidth={2} className="opacity-65 @min-[120px]:hidden" aria-hidden />
      )}
    </span>
  );
}

const KIND_ICONS = { call: Video, place: MapPin, people: Users, own: Clock };

function EventKindIcon(props: { readonly kind: EventKind["kind"]; readonly compact: boolean }) {
  const { kind, compact } = props;
  const Icon = KIND_ICONS[kind];
  return (
    <Icon
      size={12}
      strokeWidth={2}
      className={`hidden shrink-0 opacity-65 ${compact ? "@min-[72px]:block" : "@min-[120px]:block"}`}
      data-event-kind={kind}
      aria-hidden
    />
  );
}

function cursorClass(grip: BlockGrip | undefined): string {
  if (grip === undefined) return "cursor-pointer";
  return `touch-none select-none ${grip.isDragging ? "cursor-grabbing" : "cursor-grab"}`;
}

function describeGrip(grip: BlockGrip | undefined, dateKey: string) {
  if (grip === undefined) return undefined;
  return {
    "data-open-event": dateKey,
    "aria-keyshortcuts": "ArrowUp ArrowDown ArrowLeft ArrowRight",
    onPointerDown: grip.onPointerDown,
    onKeyDown: grip.onKeyDown,
  };
}

/**
 * Positioned calendar event block colored by its calendar account, opening the right drawer on
 * click.
 */
export function CalendarEventBlock({
  ev,
  calendarColor,
  ownAddresses,
  hourHeight = CALENDAR_HOUR_HEIGHT,
  compact = false,
  grip,
  onClick,
}: {
  readonly ev: CalendarEventItem;
  readonly calendarColor: string;
  readonly ownAddresses: ReadonlyArray<string>;
  readonly hourHeight?: number | undefined;
  readonly compact?: boolean | undefined;
  /** Given for the open event where it can be dragged. */
  readonly grip?: BlockGrip | undefined;
  readonly onClick: () => void;
}) {
  const st = computeEventBlockState(ev, { hourHeight, compact });
  const joinUrl = compact ? undefined : findVideoCallUrl(ev);
  const { kind, label } = findEventKind(ev, ownAddresses);
  const isSaving = useSavingStep(ev.id) !== undefined;
  const refusal = useEventRefusal(ev.id);
  const color = isSaving ? tintEvent(calendarColor, 45) : calendarColor;
  const cardStyle = calendarEventCardStyle(color, {
    past: ev.past,
    pending: st.isPending,
    attended: st.attended,
  });

  return (
    <div
      className="@container absolute"
      style={{
        top: `${String(st.topPx)}px`,
        height: `${String(st.heightPx)}px`,
        ...eventColumnStyle(ev),
      }}
    >
      <button
        type="button"
        onClick={onClick}
        {...describeGrip(grip, ev.dateKey)}
        title={`${ev.title} (${st.timeText})\n${label}`}
        style={cardStyle}
        className={`h-full w-full overflow-hidden ${cursorClass(grip)} rounded-[7px] text-left shadow-[0_0_0_1px_var(--sheet-canvas)] transition-all duration-150 hover:brightness-[0.96] ${st.stateClass} ${st.paddingClass} ${st.layoutClass} ${joinUrl === undefined ? "" : "@min-[120px]:pr-9"}`}
      >
        <div
          className={`flex items-center justify-between gap-1.5 ${st.isShort ? "min-w-0" : "w-full"}`}
        >
          <span className="inline-flex min-w-0 items-center gap-1.5">
            {joinUrl === undefined && <EventKindIcon kind={kind} compact={compact} />}
            {!compact && (
              <span className="shrink-0 text-[11.5px] font-medium tabular-nums opacity-85">
                {st.startOnly}
              </span>
            )}
            <span
              className={`truncate font-semibold tracking-[-0.01em] ${
                compact ? "text-[11.5px] leading-[14px]" : "text-[13px] leading-[17px]"
              }`}
            >
              {refusal !== undefined && `${refusal.title} · `}
              {ev.title}
            </span>
          </span>
          <EventStatusTrailing
            ev={ev}
            isPending={st.isPending}
            isProposed={st.isProposed}
            hasCall={joinUrl !== undefined}
            compact={compact}
          />
        </div>
        {!st.isShort && (
          <span
            className={`truncate opacity-85 ${
              compact ? "text-[10.5px] leading-3.5 tabular-nums" : "text-[11.5px] leading-4"
            }`}
          >
            {compact ? st.startOnly : ev.detail}
          </span>
        )}
      </button>
      {joinUrl !== undefined && (
        <button
          type="button"
          aria-label={`Join ${ev.title}`}
          onClick={() => openCallLobby({ eventId: ev.id, title: ev.title, joinUrl })}
          className={`absolute right-1.5 ${st.isShort ? "inset-y-0 my-auto" : "top-[5px]"} hidden h-[18px] w-6 cursor-pointer items-center justify-center rounded-[5px] text-ink opacity-65 hover:bg-surface-selected hover:opacity-100 @min-[120px]:inline-flex`}
        >
          <Video size={12} strokeWidth={2} />
        </button>
      )}
    </div>
  );
}
