import type { RsvpHorizonView, RsvpStatus } from "../lib/workspaceTypes.ts";

function blockToneClass(
  calendarTone: "work" | "personal" | "teams",
  isTarget: boolean,
  past: boolean,
  status: RsvpStatus,
): string {
  if (isTarget) {
    if (status === "declined") {
      return "bg-[var(--ev-past-bg)] text-ink-muted line-through opacity-55";
    }
    if (status === "proposed" || status === "accepted") {
      return "border border-[var(--ev-work-border)] bg-[var(--ev-work-bg)] text-[var(--ev-work-fg)]";
    }
    return "border-[1.5px] border-dashed border-[var(--ev-pending-border)] bg-[var(--sheet-canvas)] text-[var(--ev-work-fg)]";
  }
  if (past) {
    return "border border-[var(--ev-past-border)] bg-[var(--ev-past-bg)] text-[var(--ev-past-fg)]";
  }
  if (calendarTone === "personal") {
    return "border border-[var(--ev-personal-border)] bg-[var(--ev-personal-bg)] text-[var(--ev-personal-fg)]";
  }
  return "border border-[var(--ev-work-border)] bg-[var(--ev-work-bg)] text-[var(--ev-work-fg)]";
}

function tickAlignClass(idx: number, total: number): string {
  if (idx === 0) return "";
  if (idx === total - 1) return "-translate-x-full";
  return "-translate-x-1/2";
}

function HorizonLaneBlocks(props: {
  readonly horizon: RsvpHorizonView;
  readonly rsvpStatus: RsvpStatus;
  readonly span: number;
  readonly toPct: (hour: number) => string;
}) {
  return (
    <>
      {props.horizon.laneBlocks.map((block) => {
        const effStart =
          block.isTarget &&
          props.rsvpStatus === "proposed" &&
          props.horizon.suggestedSlot !== undefined
            ? props.horizon.suggestedSlot.startHour
            : block.startHour;
        const topCls = block.lane === "personal" ? "top-[46px]" : "top-1";
        return (
          <div
            key={block.id}
            style={{
              left: props.toPct(effStart),
              width: `${String((block.durationMinutes / 60 / props.span) * 100)}%`,
            }}
            className={`absolute ${topCls} z-[3] flex h-8 items-center overflow-hidden rounded-[6px] px-2.5 text-[12px] font-medium transition-colors duration-200 ${blockToneClass(
              block.calendarTone,
              block.isTarget,
              block.past,
              props.rsvpStatus,
            )}`}
          >
            <span className="truncate">{block.title}</span>
          </div>
        );
      })}
    </>
  );
}

/** Dynamic cross-calendar RSVP horizon strip computed from real SQLite intervals (`03`). */
export function RsvpHorizonStrip({
  horizon,
  rsvpStatus,
}: {
  readonly horizon: RsvpHorizonView;
  readonly rsvpStatus: RsvpStatus;
}) {
  const start = horizon.windowStartHour;
  const end = horizon.windowEndHour;
  const span = Math.max(1, end - start);
  const toPct = (hour: number) =>
    `${String(Math.max(0, Math.min(100, ((hour - start) / span) * 100)))}%`;
  const ticks = Array.from({ length: Math.round(span) + 1 }, (_, i) => start + i);
  const showOverlap =
    horizon.overlapRange !== undefined &&
    (rsvpStatus === "pending" || rsvpStatus === "accepted" || rsvpStatus === "maybe");

  return (
    <div className="my-5 border-y border-hairline py-4">
      <div className="relative mb-2 h-[18px] text-[12px] text-ink-muted tabular-nums">
        {ticks.map((hr, idx) => (
          <span
            key={hr}
            style={{ left: toPct(hr) }}
            className={`absolute ${tickAlignClass(idx, ticks.length)}`}
          >
            {String(hr).padStart(2, "0")}:00
          </span>
        ))}
      </div>

      <div className="relative h-[104px]">
        <div className="pointer-events-none absolute inset-x-0 top-0 bottom-5">
          {ticks.map((hr) => (
            <span
              key={hr}
              style={{ left: toPct(hr) }}
              className="absolute inset-y-0 w-px bg-hairline"
            />
          ))}
        </div>

        {showOverlap && horizon.overlapRange !== undefined && (
          <div
            style={{
              left: toPct(horizon.overlapRange.startHour),
              width: `${String(((horizon.overlapRange.endHour - horizon.overlapRange.startHour) / span) * 100)}%`,
            }}
            className="pointer-events-none absolute top-[40px] z-[2] h-[2px] rounded-full bg-overlap"
          />
        )}

        {horizon.nowHour >= start && horizon.nowHour <= end && (
          <div
            style={{ left: toPct(horizon.nowHour) }}
            className="pointer-events-none absolute top-0 bottom-5 z-[4] w-[1.5px] bg-accent"
          >
            <span className="absolute -top-[3px] -left-[3px] h-[7px] w-[7px] rounded-full bg-accent" />
            <span className="absolute -bottom-[18px] left-1/2 -translate-x-1/2 text-[11px] font-semibold whitespace-nowrap text-ink tabular-nums">
              {horizon.nowLabel}
            </span>
          </div>
        )}

        {rsvpStatus === "pending" && horizon.suggestedSlot !== undefined && (
          <div
            style={{
              left: toPct(horizon.suggestedSlot.startHour),
              width: `${String((horizon.suggestedSlot.durationMinutes / 60 / span) * 100)}%`,
            }}
            className="absolute top-[46px] z-[2] flex h-8 items-center overflow-hidden rounded-[6px] border border-dashed border-accent bg-surface-subtle px-2.5 text-[12px] font-medium text-ink"
          >
            <span className="truncate">
              Open {horizon.suggestedSlot.label.split("–")[0]?.trim()}
            </span>
          </div>
        )}

        <HorizonLaneBlocks horizon={horizon} rsvpStatus={rsvpStatus} span={span} toPct={toPct} />
      </div>
    </div>
  );
}
