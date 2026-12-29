import { CHATS } from "../data/chats.ts";
import { AppIcon } from "./AppIcon.tsx";
import { Face } from "./Face.tsx";
import { Messages } from "./Messages.tsx";
import { SendIcon } from "./SendIcon.tsx";

function ChatTabs() {
  return (
    <div className="tabs" role="tablist" aria-label="Chats">
      {CHATS.map(({ app, appName }, i) => (
        <button
          key={app}
          type="button"
          role="tab"
          id={`tab-${app}`}
          aria-controls={`log-${app}`}
          aria-selected={i === 0}
          tabIndex={i === 0 ? 0 : -1}
          data-chat={app}
        >
          <AppIcon app={app} />
          <small>{appName}</small>
        </button>
      ))}
    </div>
  );
}

export function ChatBand() {
  return (
    <section className="wrap talkto">
      <div className="talk-copy">
        <div>
          <h2>Write back without switching.</h2>
          <p className="lead">
            Answer here. They get it in Teams, Slack, WhatsApp or their mail, from you, as always.
          </p>
        </div>
        <ChatTabs />
      </div>
      <div className="thread">
        {CHATS.map(({ app, person, title }, i) => (
          <div key={app} className="with" data-with={app} hidden={i > 0}>
            <Face person={person} app={app} />
            <b>{title}</b>
          </div>
        ))}
        {CHATS.map(({ app, lines }, i) => (
          <div
            key={app}
            className="log"
            role="tabpanel"
            id={`log-${app}`}
            aria-labelledby={`tab-${app}`}
            data-log={app}
            tabIndex={-1}
            hidden={i > 0}
          >
            <Messages lines={lines} />
          </div>
        ))}
        <form className="write" id="write">
          <input
            placeholder="Write a reply"
            aria-label="Write a reply"
            autoComplete="off"
            maxLength={200}
            enterKeyHint="send"
          />
          <button type="submit" aria-label="Send">
            <SendIcon />
          </button>
        </form>
        <p className="sr" id="heard" aria-live="polite" />
      </div>
    </section>
  );
}
