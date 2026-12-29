import type { CSSProperties } from "react";

const DAY_STARTS_AT = 9;
const HOURS = [5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18];
const FIXED_EVENTS = [
  { name: "Morning tea", slot: "09:00 to 09:45", start: 9, kind: "work" },
  { name: "Dentist", slot: "11:00 to 11:45", start: 11, kind: "home" },
  { name: "Lunch with Ben", slot: "13:00 to 13:45", start: 13, kind: "home" },
];
const CHOICES = [
  { label: "10:00", start: 10 },
  { label: "10:30", start: 10.5 },
  { label: "12:00", start: 12 },
];
const INVITE_START = 10.5;

function placedAt(hour: number): CSSProperties {
  return { "--at": hour - DAY_STARTS_AT } as CSSProperties;
}

function CalendarAnswer() {
  return (
    <div className="ask">
      <p id="verdict" aria-live="polite">
        <b>Team planning</b>
        <span>Clashes with the dentist</span>
      </p>
      <div className="times" role="group" aria-label="Move it to">
        {CHOICES.map(({ label, start }) => (
          <button
            key={label}
            type="button"
            aria-pressed={start === INVITE_START}
            data-start={start}
          >
            {label}
          </button>
        ))}
      </div>
      <button type="button" className="btn small" id="suggest" aria-disabled="true">
        Suggest it
      </button>
    </div>
  );
}

function CalendarDay() {
  return (
    <div className="day clashes" id="day">
      {HOURS.map((hour) => (
        <div
          key={hour}
          className={hour >= 9 && hour <= 13 ? "hour main" : "hour"}
          style={placedAt(hour)}
        >
          <span>{`${String(hour).padStart(2, "0")}:00`}</span>
        </div>
      ))}
      <i className="overlap" id="overlap" />
      {FIXED_EVENTS.map(({ name, slot, start, kind }) => (
        <div key={name} className={`ev ${kind}`} style={placedAt(start)}>
          <b>{name}</b>
          <span>{slot}</span>
        </div>
      ))}
      <div
        className="ev invite clash"
        id="invite"
        tabIndex={0}
        role="slider"
        aria-label="Team planning, move it with the arrow keys"
        aria-valuemin={9.75}
        aria-valuemax={12.25}
        aria-valuenow={INVITE_START}
        aria-valuetext="10:30 to 11:15"
        style={placedAt(INVITE_START)}
      >
        <i className="grip" aria-hidden="true" />
        <b>Team planning</b>
        <span id="slot">10:30 to 11:15</span>
      </div>
    </div>
  );
}

export function CalendarBand() {
  return (
    <section className="cal" id="calendar">
      <div className="wrap row">
        <div>
          <h2>
            See the clash
            <br />
            before you say yes.
          </h2>
          <p className="lead">
            <span className="on-mac">
              Drag the meeting to a time that works, then suggest it to the organiser with one
              click.
            </span>
            <span className="on-phone">
              Drag the dots or pick a time that works, then suggest it to the organiser with one
              tap.
            </span>
          </p>
        </div>
        <CalendarAnswer />
      </div>
      <CalendarDay />
    </section>
  );
}
