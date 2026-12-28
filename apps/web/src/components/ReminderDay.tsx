import { ChevronLeft, ChevronRight } from "lucide-react";
import type { ReactNode } from "react";

import type { ReminderTools } from "../lib/reminderTools.ts";
import { useClock } from "../lib/useClock.ts";
import { useReminderDay } from "../lib/useReminderDay.ts";
import type { ReminderSummaryView } from "../lib/workspaceTypes.ts";
import { ReminderDayGrid } from "./ReminderDayGrid.tsx";
import { PaneDivider } from "./ui/pane-divider.tsx";

function DayButton(props: {
  readonly label: string;
  readonly isDisabled?: boolean;
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={props.label}
      title={props.label}
      disabled={props.isDisabled}
      onClick={props.onClick}
      className="airdust-press inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-[8px] text-[var(--toolbar-icon)] hover:bg-surface-selected disabled:cursor-default disabled:opacity-35 disabled:hover:bg-transparent"
    >
      {props.children}
    </button>
  );
}

/** Your day beside a reminder, where it is dragged to a free time or moved with one press. */
export function ReminderDay(props: {
  readonly reminder: ReminderSummaryView;
  readonly tools: ReminderTools;
  readonly onMove: (dueAt: number) => void;
}) {
  const { reminder, tools } = props;
  const { useUtc, nowMs } = tools.clock;
  const clock = useClock(useUtc ? nowMs : undefined);
  const { calendars } = tools;
  const day = useReminderDay({ reminder, calendars, clock, onMove: props.onMove });
  return (
    <section
      aria-label="Your day"
      className={`airdust-side-pane relative flex min-h-0 w-[var(--chosen-side,316px)] max-w-[60%] shrink-0 flex-col border-l border-hairline @max-[640px]:w-auto @max-[640px]:max-w-none @max-[640px]:border-t @max-[640px]:border-l-0 ${day.isDone ? "@max-[640px]:hidden" : ""}`}
    >
      <header className="flex h-[50px] shrink-0 items-center gap-0.5 pt-1.5 pr-2.5 pl-[18px] @max-[640px]:hidden">
        <h3 className="min-w-0 flex-1 truncate text-[14.5px] font-[650] text-ink">{day.label}</h3>
        {!day.isDone && (
          <>
            <DayButton
              label="Day before"
              isDisabled={!day.canGoBack}
              onClick={() => day.goByDays(-1)}
            >
              <ChevronLeft size={17} aria-hidden="true" />
            </DayButton>
            <DayButton label="Day after" isDisabled={!day.canGoOn} onClick={() => day.goByDays(1)}>
              <ChevronRight size={17} aria-hidden="true" />
            </DayButton>
          </>
        )}
      </header>
      <div className="flex min-h-0 flex-1 @max-[640px]:hidden">
        <ReminderDayGrid title={reminder.title} day={day} calendars={calendars} />
      </div>
      <div className="flex h-[60px] shrink-0 items-start gap-1.5 pt-3 pr-4 pl-[18px]">
        {!day.isDone &&
          day.quickPlaces.map((place) => (
            <button
              key={place.label}
              type="button"
              title={
                place.minute === undefined
                  ? `No free time ${place.label.toLowerCase()}`
                  : place.label
              }
              disabled={place.minute === undefined}
              onClick={() => day.goTo(place)}
              className="airdust-press h-8 min-w-0 flex-auto cursor-pointer truncate rounded-full bg-ink/7 px-3 text-[13px] font-semibold text-ink not-first:shrink-0 hover:bg-soft-strong disabled:cursor-default disabled:opacity-35 disabled:hover:bg-ink/7"
            >
              {place.label}
            </button>
          ))}
      </div>
      <PaneDivider
        pane="side"
        label="Resize your day"
        edge="left"
        className="@max-[640px]:hidden"
      />
    </section>
  );
}
