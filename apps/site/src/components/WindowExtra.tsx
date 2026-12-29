import type { ReactNode } from "react";

import type { InboxEntry } from "../data/inbox.ts";

const SLIDE_BARS = [
  { month: "Aug", height: "38%" },
  { month: "Sep", height: "52%" },
  { month: "Oct", height: "47%" },
  { month: "Nov", height: "92%" },
];

function Slide() {
  return (
    <>
      <button type="button" className="file" id="file" aria-expanded="true" aria-controls="slide">
        <i>PDF</i>
        <span>
          <b>Numbers for Thursday</b>14 pages, 1.8 MB
        </span>
      </button>
      <div className="slide" id="slide">
        <b>Slide six</b>
        <div aria-hidden="true">
          {SLIDE_BARS.map(({ month, height }) => (
            <i key={month} style={{ height }} />
          ))}
        </div>
        <p>
          {SLIDE_BARS.map(({ month }) => (
            <span key={month}>{month}</span>
          ))}
        </p>
      </div>
    </>
  );
}

interface ChoiceProps {
  readonly id: string;
  readonly children: ReactNode;
}

function Choice({ id, children }: ChoiceProps) {
  return (
    <button type="button" data-choice={id} aria-pressed="false">
      {children}
    </button>
  );
}

function Invite() {
  return (
    <>
      <div className="when">
        <b>Today, 10:30 to 11:15</b>
        <span>Ines Carvalho invited you. The dentist is at 11:00.</span>
        <div>
          <Choice id="going">I’m going</Choice>
          <Choice id="maybe">Maybe</Choice>
          <Choice id="later">Suggest 12:00</Choice>
        </div>
      </div>
      <div className="mini" aria-hidden="true">
        <span>10:00</span>
        <span>11:00</span>
        <span>12:00</span>
        <span>13:00</span>
        <i className="c">Lunch with Ben</i>
        <i className="a">Team planning</i>
        <i className="b">Dentist</i>
      </div>
    </>
  );
}

function Reminder() {
  return (
    <div className="when">
      <b>The good one</b>
      <span>A reminder for today.</span>
      <div>
        <Choice id="done">Done</Choice>
        <Choice id="tomorrow">Tomorrow</Choice>
      </div>
    </div>
  );
}

function Ticket() {
  return (
    <div className="when">
      <b>Thursday, 07:40</b>
      <span>Coach 4, seat 21, by the window. Bring a jumper, coach 4 is always cold.</span>
    </div>
  );
}

interface WindowExtraProps {
  readonly extra: NonNullable<InboxEntry["extra"]>;
}

export function WindowExtra({ extra }: WindowExtraProps) {
  switch (extra) {
    case "slide":
      return <Slide />;
    case "invite":
      return <Invite />;
    case "reminder":
      return <Reminder />;
    case "ticket":
      return <Ticket />;
  }
}
