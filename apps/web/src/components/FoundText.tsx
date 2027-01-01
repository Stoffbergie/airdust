import { use } from "react";

import { FoundWordsContext } from "../lib/foundWords.ts";
import { MatchedText } from "./search/MatchedText.tsx";

/** Text of a row, with the words it was found by in bold. */
export function FoundText({ text }: { readonly text: string }) {
  const words = use(FoundWordsContext);
  if (words.length === 0) return text;
  return <MatchedText text={text} words={words} boldClass="font-bold text-ink" />;
}
