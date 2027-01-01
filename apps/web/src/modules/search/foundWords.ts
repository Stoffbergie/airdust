import { createContext } from "react";

const NO_WORDS: ReadonlyArray<string> = [];

/** The words that the rows of a list were found by. */
export const FoundWordsContext = createContext(NO_WORDS);
