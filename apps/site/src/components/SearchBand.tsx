import { FIRST_SEARCH, SEARCH_EXAMPLES, SEARCH_HITS, type SearchHit } from "../data/searchHits.ts";
import { AppIcon } from "./AppIcon.tsx";
import { LineIcon } from "./LineIcon.tsx";

interface HitProps {
  readonly hit: SearchHit;
  readonly isShown: boolean;
}

function Hit({ hit, isShown }: HitProps) {
  return (
    <button
      type="button"
      className="hit"
      aria-expanded="false"
      data-k={hit.keywords}
      hidden={!isShown}
    >
      <AppIcon app={hit.app} />
      <span>
        <b>{hit.name}</b>
        <em>{hit.line}</em>
        <i className="more">{hit.more}</i>
      </span>
      <time>{hit.date}</time>
    </button>
  );
}

export function SearchBand() {
  return (
    <section className="find">
      <div className="wrap">
        <h2>
          Which app was it in?
          <br />
          Never mind.
        </h2>
        <p className="lead">
          Type a word you remember. One search looks through your mail, chats, calendar, notes and
          reminders. Settled ones too.
        </p>
        <div className="ask-big">
          <div className="ask-line">
            <input
              id="find"
              defaultValue={FIRST_SEARCH}
              placeholder="Search"
              aria-label="Search every app"
              autoComplete="off"
              spellCheck={false}
              enterKeyHint="search"
            />
            <button type="button" id="wipe" aria-label="Clear the search">
              <LineIcon weight={2.4}>
                <path d="M6 6l12 12M18 6 6 18" />
              </LineIcon>
            </button>
          </div>
          <div className="fit" id="fit">
            <div id="found">
              <div id="hits" className="one">
                {SEARCH_HITS.map((hit, i) => (
                  <Hit key={hit.more} hit={hit} isShown={i === 0} />
                ))}
              </div>
              <p className="none" id="none" hidden>
                Nothing like that here. It’s a small demo, so try one of these.
              </p>
            </div>
          </div>
        </div>
        <div className="chips">
          <span>Or try</span>
          {SEARCH_EXAMPLES.map((words) => (
            <button key={words} type="button" data-say={words}>
              {words}
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
