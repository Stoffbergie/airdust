import type { CSSProperties } from "react";

import { buildPeriodCols, toDateKey } from "../calendar/times/calendarDates.ts";
import { AirdustMark } from "./AirdustMark.tsx";

interface HintEvent {
  readonly title: string;
  readonly time: string;
  readonly top: number;
  readonly tall: number;
  readonly tint: string;
}

const DAYS: ReadonlyArray<ReadonlyArray<HintEvent>> = [
  [
    { title: "Planning", time: "09:00", top: 96, tall: 74, tint: "--blue" },
    { title: "Design review", time: "14:00", top: 300, tall: 96, tint: "--violet" },
  ],
  [
    { title: "Architecture sync", time: "10:30", top: 140, tall: 62, tint: "--blue" },
    { title: "Dentist", time: "11:00", top: 186, tall: 60, tint: "--amber" },
    { title: "Release notes", time: "16:30", top: 360, tall: 80, tint: "--green" },
  ],
  [
    { title: "Launch week", time: "09:30", top: 110, tall: 120, tint: "--green" },
    { title: "One to one", time: "16:00", top: 330, tall: 60, tint: "--blue" },
  ],
  [{ title: "Board dry run", time: "15:00", top: 240, tall: 82, tint: "--pink" }],
];

/** A drawing of a week in Airdust, with the question that macOS asks in front of it. */
export function CalendarHint({ nowMs }: { readonly nowMs: number }) {
  const today = toDateKey(nowMs, false);
  const week = buildPeriodCols({ selectedDateKey: today, todayDateKey: today, count: 5 });
  return (
    <div className="week-hint" aria-hidden="true">
      <div className="week-hint-sheet">
        {DAYS.map((events, index) => (
          <div key={week[index]?.dateKey} className="week-hint-day">
            <header>
              {week[index]?.label.split(" ")[0]}
              <b>{week[index]?.label.split(" ")[1]}</b>
            </header>
            {events.map(({ title, time, top, tall, tint }) => {
              const place = { "--top": top, "--tall": tall, "--tint": `var(${tint})` };
              return (
                <div key={title} style={place as CSSProperties}>
                  <b>{title}</b>
                  {time}
                </div>
              );
            })}
          </div>
        ))}
      </div>
      <div className="week-hint-question">
        <AirdustMark side={56} />
        <b>“Airdust” would like full access to your calendar</b>
        <p>Your events stay on this Mac.</p>
        <u className="is-yes">Allow Full Access</u>
        <u>Don’t Allow</u>
      </div>
    </div>
  );
}
