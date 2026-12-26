import type { CSSProperties } from "react";

import { findEventColor, type ShownCalendars } from "../lib/calendarColors.ts";
import { measureMinutes } from "../lib/meetingAsk.ts";
import { formatHourOfDay } from "../lib/meetingTimes.ts";
import { useMovedBlock } from "../lib/useMovedBlock.ts";
import type { RsvpHorizonView } from "../lib/workspaceTypes.ts";

type LaneBlock = RsvpHorizonView["laneBlocks"][number];

const OTHERS_TOP_PX = 80;
const OTHERS_HEIGHT_PX = 40;
const MAX_HOUR_LABELS = 10;

/** Places a stretch of the day on a strip that shows the hours from `start` to `end`. */
interface StripScale {
  readonly start: number;
  readonly end: number;
}

function placeSpan(scale: StripScale, startHour: number, endHour: number): CSSProperties {
  const hours = scale.end - scale.start;
  const from = Math.max(startHour, scale.start);
  const until = Math.min(endHour, scale.end);
  return {
    left: `${String(((from - scale.start) / hours) * 100)}%`,
    width: `max(4px, calc(${String((Math.max(0, until - from) / hours) * 100)}% - 3px))`,
  };
}

function endOf(block: Pick<LaneBlock, "startHour" | "durationMinutes">): number {
  return block.startHour + block.durationMinutes / 60;
}

function HourLines({ scale }: { readonly scale: StripScale }) {
  const hours = Array.from({ length: scale.end - scale.start }, (_, index) => scale.start + index);
  const hoursPerLabel = Math.ceil(hours.length / MAX_HOUR_LABELS);
  return hours.map((hour) => (
    <span
      key={hour}
      style={{ left: `${String(((hour - scale.start) / hours.length) * 100)}%` }}
      className="absolute inset-y-0 border-l border-hairline pl-[7px] text-[12px] leading-4 text-ink-muted tabular-nums"
    >
      {(hour - scale.start) % hoursPerLabel === 0 && formatHourOfDay(hour)}
    </span>
  ));
}

function OtherEvent(props: {
  readonly block: LaneBlock;
  readonly scale: StripScale;
  readonly color: string;
}) {
  const { block, scale, color } = props;
  const rowHeight = OTHERS_HEIGHT_PX / block.rowCount;
  return (
    <div
      title={`${block.title}, ${formatHourOfDay(block.startHour)} – ${formatHourOfDay(endOf(block))}`}
      style={{
        ...placeSpan(scale, block.startHour, endOf(block)),
        top: OTHERS_TOP_PX + block.row * rowHeight,
        height: rowHeight - (block.rowCount > 1 ? 2 : 0),
        background: `color-mix(in srgb, ${color} 15%, var(--sheet-canvas))`,
        boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${color} 44%, var(--sheet-canvas))`,
      }}
      className="absolute flex items-center overflow-hidden rounded-[10px] px-2 text-[13px] font-medium text-ink"
    >
      {block.rowCount <= 2 && <span className="truncate">{block.title}</span>}
    </div>
  );
}

interface MeetingDayStripProps {
  readonly horizon: RsvpHorizonView;
  readonly calendars: ShownCalendars;
  readonly nowHour: number;
  /** Where the meeting is shown, which can be another time than its own. */
  readonly startHour: number;
  readonly clash: RsvpHorizonView["clash"];
  readonly isDeclined: boolean;
  readonly freeSlot: RsvpHorizonView["suggestedSlot"];
  readonly sliderRange: {
    readonly earliest: number;
    readonly latest: number;
    readonly canSlide: boolean;
  };
  /** Not set when the meeting cannot be moved. */
  readonly onMove: ((startHour: number) => void) | undefined;
  readonly onPickFree: (startHour: number) => void;
}

function MeetingBlock(
  props: Omit<MeetingDayStripProps, "calendars" | "clash" | "freeSlot" | "onPickFree"> & {
    readonly scale: StripScale;
    readonly target: LaneBlock;
  },
) {
  const { horizon, scale, target, startHour, isDeclined, sliderRange, onMove } = props;
  const hours = measureMinutes(horizon) / 60;
  const endHour = startHour + hours;
  const { earliest, latest, canSlide } = sliderRange;
  const { isDragging, handlers } = useMovedBlock({
    startHour,
    homeHour: target.startHour,
    earliest,
    latest,
    spanHours: scale.end - scale.start,
    onMove,
  });
  const canMove = onMove !== undefined && canSlide;
  const slider = {
    role: "slider",
    tabIndex: 0,
    "aria-label": "Move the meeting",
    "aria-valuemin": Math.min(earliest, startHour),
    "aria-valuemax": Math.max(latest, startHour),
    "aria-valuenow": startHour,
    "aria-valuetext": `${formatHourOfDay(startHour)} to ${formatHourOfDay(endHour)}`,
    ...handlers,
  };
  return (
    <div
      title={horizon.title}
      {...(canMove ? slider : {})}
      style={placeSpan(scale, startHour, endHour)}
      className={`absolute top-[30px] z-[3] flex h-11 items-center overflow-hidden rounded-[10px] px-[11px] text-[13px] font-semibold ${
        isDragging
          ? "cursor-grabbing"
          : "transition-[left] duration-[420ms] ease-[cubic-bezier(.2,.9,.2,1)]"
      } ${canMove ? "touch-none select-none" : ""} ${canMove && !isDragging ? "cursor-grab" : ""} ${
        isDeclined
          ? "bg-surface-selected text-ink-muted line-through"
          : "bg-accent text-accent-fg shadow-[0_8px_20px_-10px_rgb(0_0_0/0.5)]"
      }`}
    >
      <span className="truncate">{horizon.title}</span>
    </div>
  );
}

/** The hours around a meeting: the meeting itself, everything else that day, and the time now. */
export function MeetingDayStrip(props: MeetingDayStripProps) {
  const { horizon, startHour, nowHour, freeSlot, isDeclined, onMove } = props;
  const target = horizon.laneBlocks.find((block) => block.isTarget);
  if (target === undefined) return null;
  const scale = { start: horizon.windowStartHour, end: horizon.windowEndHour };
  const others = horizon.laneBlocks.filter((block) => !block.isTarget);
  const clash = isDeclined ? undefined : props.clash;
  const clashStart = Math.max(startHour, clash?.startHour ?? 0);

  const hidesOwnStart = Math.min(startHour, freeSlot?.startHour ?? startHour) < target.startHour;

  return (
    <div className="relative mt-[30px] h-[132px] overflow-x-clip">
      <HourLines scale={scale} />
      {others.map((block) => (
        <OtherEvent
          key={block.id}
          block={block}
          scale={scale}
          color={findEventColor(block, props.calendars)}
        />
      ))}
      {startHour !== target.startHour && (
        <div
          style={placeSpan(scale, target.startHour, endOf(target))}
          className={`@container absolute top-[30px] flex h-11 items-center overflow-hidden rounded-[10px] border border-dashed border-hairline-strong px-2 text-[12px] whitespace-nowrap text-ink-muted ${
            hidesOwnStart ? "justify-end" : ""
          }`}
        >
          <span className="hidden @min-[84px]:inline">Still&nbsp;</span>
          {formatHourOfDay(target.startHour)}
        </div>
      )}
      {freeSlot !== undefined && freeSlot.startHour !== startHour && (
        <button
          type="button"
          disabled={onMove === undefined}
          aria-label={`Move the meeting to ${formatHourOfDay(freeSlot.startHour)}, when you are free`}
          onClick={() => props.onPickFree(freeSlot.startHour)}
          style={placeSpan(scale, freeSlot.startHour, endOf(freeSlot))}
          className="absolute top-[30px] flex h-11 cursor-pointer items-center justify-center rounded-[10px] border border-dashed border-ok/55 bg-[color-mix(in_srgb,var(--ok)_10%,var(--sheet-canvas))] text-[13px] font-semibold text-ok hover:bg-[color-mix(in_srgb,var(--ok)_16%,var(--sheet-canvas))] disabled:pointer-events-none"
        >
          Free
        </button>
      )}
      <MeetingBlock {...props} scale={scale} target={target} />
      {clash !== undefined && (
        <span
          aria-hidden="true"
          style={{
            ...placeSpan(scale, clashStart, clashStart + clash.minutes / 60),
            backgroundImage: `repeating-linear-gradient(135deg, ${findEventColor(clash, props.calendars)} 0 1.5px, transparent 1.5px 7px)`,
          }}
          className="pointer-events-none absolute top-[30px] z-[4] h-[90px] rounded-[10px] opacity-65"
        />
      )}
      {nowHour >= scale.start && nowHour <= scale.end && (
        <span
          aria-hidden="true"
          style={{ left: placeSpan(scale, nowHour, nowHour).left }}
          className="pointer-events-none absolute top-5 bottom-0 z-[2] w-0.5 bg-[var(--now-line)] before:absolute before:-top-1 before:-left-[3px] before:h-2 before:w-2 before:rounded-full before:bg-[var(--now-line)]"
        />
      )}
    </div>
  );
}
