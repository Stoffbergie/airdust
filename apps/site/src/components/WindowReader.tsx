import { INBOX, type InboxEntry } from "../data/inbox.ts";
import { AppIcon } from "./AppIcon.tsx";
import { LineIcon } from "./LineIcon.tsx";
import { Messages } from "./Messages.tsx";
import { SendIcon } from "./SendIcon.tsx";
import { TickIcon } from "./TickIcon.tsx";
import { WindowExtra } from "./WindowExtra.tsx";

function canAnswer({ kind }: InboxEntry): boolean {
  return kind === "mail" || kind === "chats";
}

export function WindowReader() {
  return (
    <div className="reader">
      <button type="button" className="back" id="back">
        <LineIcon weight={2.2}>
          <path d="m15 5-7 7 7 7" />
        </LineIcon>
        Inbox
      </button>
      {INBOX.map((entry, i) => (
        <article
          key={entry.name}
          data-read={i}
          data-can={canAnswer(entry) ? "yes" : "no"}
          hidden={i > 0}
        >
          <header>
            <AppIcon app={entry.app} />
            <b>{entry.heading}</b>
            <button
              type="button"
              className="tick"
              data-settle={i}
              aria-label={`Settle ${entry.name}`}
              title="Settle"
            >
              <TickIcon />
            </button>
          </header>
          <div className="talk" role="group" aria-label={`Messages, ${entry.name}`}>
            {entry.lines !== undefined && <Messages lines={entry.lines} />}
            {entry.extra !== undefined && <WindowExtra extra={entry.extra} />}
          </div>
        </article>
      ))}
      <form className="fake" id="fake">
        <input
          placeholder="Write a reply"
          aria-label="Reply in the app window"
          autoComplete="off"
          maxLength={160}
        />
        <button type="submit" aria-label="Send">
          <SendIcon />
        </button>
      </form>
    </div>
  );
}
