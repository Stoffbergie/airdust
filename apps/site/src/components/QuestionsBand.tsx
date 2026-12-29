import { ISSUES_URL } from "../data/links.ts";
import { FIRST_QUESTIONS, MORE_QUESTIONS, type Question } from "../data/questions.tsx";

/** Without the page's script nothing can open the rest, so it is open from the start. */
const NO_SCRIPT_CSS = "#rest[hidden]{display:block!important}#rest-button{display:none!important}";

interface QuestionRowProps {
  readonly entry: Question;
}

function QuestionRow({ entry }: QuestionRowProps) {
  return (
    <details id={entry.anchor}>
      <summary>
        {entry.question}
        <svg
          width={26}
          height={26}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
          strokeLinecap="round"
          aria-hidden="true"
        >
          <path d="M12 5v14M5 12h14" />
        </svg>
      </summary>
      {entry.answer}
    </details>
  );
}

export function QuestionsBand() {
  return (
    <section className="wrap q" id="questions">
      <div className="q-side">
        <h2>Questions</h2>
        <p className="lead">
          Something else on your mind? <a href={ISSUES_URL}>Ask on GitHub</a>. It’s public, so leave
          out anything private.
        </p>
      </div>
      <div className="faq">
        {FIRST_QUESTIONS.map((entry) => (
          <QuestionRow key={entry.question} entry={entry} />
        ))}
        <button type="button" className="btn small" id="rest-button">
          {MORE_QUESTIONS.length} more questions
        </button>
        <noscript>
          <style>{NO_SCRIPT_CSS}</style>
        </noscript>
        <div id="rest" hidden>
          {MORE_QUESTIONS.map((entry) => (
            <QuestionRow key={entry.question} entry={entry} />
          ))}
        </div>
      </div>
    </section>
  );
}
