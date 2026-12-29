import { INBOX, type InboxDay } from "../data/inbox.ts";
import { Face } from "./Face.tsx";

const DAYS: ReadonlyArray<InboxDay> = ["Today", "Yesterday"];

interface DayRowsProps {
  readonly day: InboxDay;
}

function DayRows({ day }: DayRowsProps) {
  return (
    <>
      <h4 data-day={day}>{day}</h4>
      {INBOX.map(
        (entry, i) =>
          entry.day === day && (
            <button
              key={entry.name}
              type="button"
              className="mail"
              data-kind={entry.kind}
              data-day={day}
              data-open={i}
              aria-current={i === 0 ? "true" : undefined}
            >
              <Face person={entry.person} app={entry.app} />
              <span>
                <b>{entry.name}</b>
                {entry.isClash === true ? <em>{entry.line}</em> : entry.line}
              </span>
              <time>{entry.time}</time>
            </button>
          ),
      )}
    </>
  );
}

export function WindowList() {
  return (
    <div className="mails">
      <h3>Inbox</h3>
      {DAYS.map((day) => (
        <DayRows key={day} day={day} />
      ))}
      <div className="empty" id="empty" hidden>
        <strong>Clear.</strong>
        <p>Go outside. It’ll keep.</p>
        <button type="button" id="refill">
          Bring them back
        </button>
      </div>
    </div>
  );
}
