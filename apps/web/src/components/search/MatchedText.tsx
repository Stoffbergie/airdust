import { splitMatchedWords } from "../../lib/search/matchedWords.ts";

/** Text with the words that were looked for in bold. */
export function MatchedText(props: {
  readonly text: string;
  readonly words: ReadonlyArray<string>;
  readonly exactWords?: ReadonlySet<string> | undefined;
  readonly allowMidWord?: boolean | undefined;
  readonly boldClass: string;
}) {
  return splitMatchedWords(props.text, props.words, {
    exactWords: props.exactWords,
    allowMidWord: props.allowMidWord,
  }).map(({ start, text, isMatched }) =>
    isMatched ? (
      <b key={start} className={props.boldClass}>
        {text}
      </b>
    ) : (
      text
    ),
  );
}
