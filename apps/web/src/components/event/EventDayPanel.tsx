import { ChevronLeft, ChevronRight } from "lucide-react";
import { type ReactNode, useState } from "react";

import {
  createMinuteScale,
  findShownHours,
  laneWidth,
  layoutDay,
  listHours,
  type MinuteSpan,
} from "../../lib/event/dayPanel.ts";
import type { EventPerson } from "../../lib/event/eventForm.ts";
import { formatMinute } from "../../lib/event/formTimes.ts";
import type { CalendarEventItem } from "../../lib/workspaceTypes.ts";
import { IconButton } from "../ui/icon-button.tsx";
import { EventBlock } from "./EventBlock.tsx";
import { PersonFace } from "./PersonFace.tsx";

const FIRST_COLUMN_PX = 58;

/** The day of someone who is invited. */
export interface DayLane {
  readonly person: EventPerson;
  readonly isKnown: boolean;
  /** Whether they have something else on at the time of the event. */
  readonly isBusy: boolean;
  readonly busy: ReadonlyArray<MinuteSpan>;
}

type Scale = ReturnType<typeof createMinuteScale>;

function PersonLane(props: {
  readonly lane: DayLane;
  readonly right: number;
  readonly width: number;
  readonly scale: Scale;
}) {
  const { lane, scale } = props;
  const { person, isKnown, isBusy } = lane;
  let ring = "";
  if (isBusy) ring = "shadow-[0_0_0_2px_var(--color-pane),0_0_0_4px_var(--flag)]";
  else if (!isKnown) ring = "outline outline-1 outline-dashed outline-ink-muted outline-offset-1";
  return (
    <div
      title={isKnown ? person.name : `${person.name}, times not known`}
      className="absolute inset-y-0"
      style={{ right: props.right, width: props.width }}
    >
      <PersonFace
        person={person}
        className={`absolute top-1.5 left-1/2 -ml-[11px] h-[22px] w-[22px] rounded-full ${ring}`}
      />
      {lane.busy.map((span) => (
        <span
          key={`${String(span.from)}-${String(span.to)}`}
          className="absolute inset-x-0.5 rounded-[5px] bg-ink/9"
          style={{ top: scale.toTop(span.from, 1), height: scale.toHeight(span, 2) }}
        />
      ))}
    </div>
  );
}

function OwnEvents(props: {
  readonly events: ReturnType<typeof layoutDay>;
  readonly right: number;
  readonly scale: Scale;
  readonly colorOf: (event: CalendarEventItem) => string;
}) {
  const room = `(100% - ${String(FIRST_COLUMN_PX + props.right)}px)`;
  return props.events.map(({ event, span }) => {
    const { conflictColumn, conflictColumns } = event;
    const color = props.colorOf(event);
    const isLast = conflictColumn + 1 >= conflictColumns;
    return (
      <div
        key={`${event.id} ${String(span.from)}`}
        title={`${event.title}, ${formatMinute(span.from)} – ${formatMinute(span.to)}`}
        className="absolute flex min-h-3 items-start overflow-hidden rounded-[7px] px-[9px] text-[12.5px] leading-4 font-medium text-ink"
        style={{
          top: props.scale.toTop(span.from, 1),
          height: props.scale.toHeight(span, 2),
          left: `calc(${String(FIRST_COLUMN_PX)}px + ${room} * ${String(conflictColumn / conflictColumns)})`,
          width: `calc(${room} / ${String(conflictColumns)} - ${isLast ? "0" : "2"}px)`,
          background: `color-mix(in srgb, ${color} 15%, var(--sheet-canvas))`,
          boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${color} 44%, var(--sheet-canvas))`,
        }}
      >
        <span className="flex max-h-[22px] min-h-full min-w-0 items-center gap-1.5">
          <span
            aria-hidden="true"
            className="h-1.5 w-1.5 shrink-0 rounded-full"
            style={{ background: color }}
          />
          <span className="truncate">{event.title}</span>
        </span>
      </div>
    );
  });
}

/** The day of the event: what the reader has on, when the others are busy, and the event itself. */
export function EventDayPanel(props: {
  readonly dayName: string;
  readonly dateKey: string;
  readonly events: ReadonlyArray<CalendarEventItem>;
  readonly lanes: ReadonlyArray<DayLane>;
  readonly block: {
    readonly title: string;
    readonly color: string;
    readonly span: MinuteSpan;
    readonly endMinute: number;
    readonly isAllDay: boolean;
  };
  readonly colorOf: (event: CalendarEventItem) => string;
  readonly onStep: (days: number) => void;
  readonly onMove: (span: MinuteSpan, isResize: boolean) => void;
  /** Whether the time suits everyone. */
  readonly footer: ReactNode;
}) {
  const { block, lanes } = props;
  const [heldHours, setHeldHours] = useState<MinuteSpan>();
  const events = layoutDay(props.events, props.dateKey);
  const spans = events.map(({ span }) => span);
  const shown = heldHours ?? findShownHours(block.isAllDay ? spans : [...spans, block.span]);
  const scale = createMinuteScale(shown, lanes.length > 0);
  const width = laneWidth(lanes.length);
  const lanesWidth = width * lanes.length;

  return (
    <>
      <header className="flex h-[58px] shrink-0 items-center gap-0.5 pr-2.5 pl-[18px]">
        <h3 className="min-w-0 flex-1 truncate text-[14.5px] font-[650] text-ink">
          {props.dayName}
        </h3>
        <IconButton label="Day before" onClick={() => props.onStep(-1)}>
          <ChevronLeft size={17} />
        </IconButton>
        <IconButton label="Day after" onClick={() => props.onStep(1)}>
          <ChevronRight size={17} />
        </IconButton>
      </header>
      <div className="relative mr-3.5 min-h-0 flex-1 overflow-clip [overflow-clip-margin:5px]">
        {listHours(shown).map((minute) => (
          <div
            key={minute}
            className="absolute right-0 left-[54px] h-px bg-hairline"
            style={{ top: scale.toTop(minute) }}
          >
            <span className="absolute -top-2 right-full mr-2 text-[11.5px] leading-4 text-ink-muted tabular-nums">
              {formatMinute(minute)}
            </span>
          </div>
        ))}
        {lanes.map((lane, index) => (
          <PersonLane
            key={lane.person.email}
            lane={lane}
            width={width}
            right={(lanes.length - 1 - index) * width}
            scale={scale}
          />
        ))}
        <OwnEvents
          events={events}
          right={lanes.length > 0 ? lanesWidth + 6 : 0}
          scale={scale}
          colorOf={props.colorOf}
        />
        <EventBlock
          {...block}
          lanesWidth={lanesWidth}
          shown={shown}
          scale={scale}
          onDragging={(isDragging) => setHeldHours(isDragging ? shown : undefined)}
          onMove={props.onMove}
        />
      </div>
      <div className="flex min-h-[52px] shrink-0 items-center border-t border-hairline py-2 pr-3.5 pl-[18px] [&>*]:flex-1">
        {props.footer}
      </div>
    </>
  );
}
