import { findEventColor, type ShownCalendars } from "../lib/calendarColors.ts";
import { formatHourOfDay } from "../lib/meetingTimes.ts";
import type { HoverPeekView } from "../lib/workspaceTypes.ts";

type InvitePeek = Extract<HoverPeekView, { readonly kind: "calendar" }>;
type Span = NonNullable<InvitePeek["span"]>;

function endOf(span: Span): number {
  return span.startHour + span.durationMinutes / 60;
}

/** The hours an invite and what it runs into take up, as two short bars. */
export function PeekDay(props: {
  readonly peek: InvitePeek;
  readonly span: Span;
  readonly calendars: ShownCalendars;
}) {
  const { span, peek } = props;
  const { title, clash, clashSpan, freeSlot } = peek;
  const shown = [span, clashSpan, freeSlot].filter((part) => part !== undefined);
  const first = Math.floor(Math.min(...shown.map((part) => part.startHour)));
  const last = Math.max(first + 2, Math.ceil(Math.max(...shown.map(endOf))));
  const toPercent = (hour: number) => `${String(((hour - first) / (last - first)) * 100)}%`;
  const place = (from: number, until: number) => ({
    left: toPercent(from),
    width: `max(4px, ${toPercent(first + until - from)})`,
  });
  const color = clash === undefined ? "var(--ink)" : findEventColor(clash, props.calendars);
  return (
    <div className={`relative mt-3 mb-2.5 ${clash === undefined ? "h-[46px]" : "h-[72px]"}`}>
      {clash !== undefined && clashSpan !== undefined && (
        <span
          style={place(
            Math.max(span.startHour, clashSpan.startHour),
            Math.min(
              endOf(span),
              endOf(clashSpan),
              Math.max(span.startHour, clashSpan.startHour) + clash.minutes / 60,
            ),
          )}
          className="absolute -top-[3px] h-[54px] rounded-[5px] bg-[color-mix(in_srgb,var(--overlap)_20%,transparent)]"
        />
      )}
      <span
        style={place(span.startHour, endOf(span))}
        className="absolute top-0 h-[22px] truncate rounded-[6px] bg-ink px-2 text-[11.5px] leading-[22px] font-medium text-[var(--sheet-canvas)]"
      >
        {title}
      </span>
      {clash !== undefined && clashSpan !== undefined && (
        <span
          style={{
            ...place(clashSpan.startHour, endOf(clashSpan)),
            background: `color-mix(in srgb, ${color} 15%, var(--sheet-canvas))`,
            boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${color} 44%, var(--sheet-canvas))`,
          }}
          className="absolute top-[26px] h-[22px] truncate rounded-[6px] px-2 text-[11.5px] leading-[22px] font-medium text-ink"
        >
          {clash.title}
        </span>
      )}
      <span className="absolute inset-x-0 bottom-0 flex justify-between text-[11px] leading-[14px] text-ink-muted tabular-nums">
        {[first, (first + last) / 2, last].map((hour) => (
          <span key={hour}>{formatHourOfDay(hour)}</span>
        ))}
      </span>
    </div>
  );
}
