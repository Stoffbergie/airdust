import { SETTLE_LIST } from "../data/inbox.ts";
import { Face } from "./Face.tsx";
import { TickIcon } from "./TickIcon.tsx";

export function SettleBand() {
  return (
    <section className="settle" id="settle">
      <div className="wrap settle-grid">
        <div className="settle-copy">
          <h2>
            Settle it,
            <br />
            and it’s dust.
          </h2>
          <p className="lead">
            Done with a message? Settle it with a tick. It leaves this list, stays safe in its own
            app, and comes back if they write again.
          </p>
        </div>
        <div className="pile">
          <canvas id="pile" aria-hidden="true" />
        </div>
        <div className="list">
          <h3 tabIndex={-1} id="inbox-name">
            Inbox <span id="left">{SETTLE_LIST.length}</span>
          </h3>
          <button type="button" id="put-back" hidden>
            Undo
          </button>
          <ul id="items">
            {SETTLE_LIST.map(({ app, person, name, line }) => (
              <li key={name} className="item">
                <div>
                  <div className="in">
                    <Face person={person} app={app} />
                    <p>
                      <b>{name}</b>
                      {line}
                    </p>
                    <button type="button" className="ok" aria-label={`Settle ${name}`}>
                      <TickIcon />
                    </button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
          <div className="clear" id="clear" hidden>
            <strong tabIndex={-1}>Clear.</strong>
            <p>Go outside. It’ll keep.</p>
            <button type="button" id="again">
              Bring them back
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
