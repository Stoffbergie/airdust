import type { SearchAnswerView } from "@airdust/contracts";

/** A stretch of the typed text that was understood as a person, a time or a kind. */
export interface TypedStretch {
  readonly start: number;
  readonly end: number;
}

/**
 * The stretches to mark. After typing on, those of the last answer stay as long as their words are
 * still the same ones, so that marks do not blink with every letter.
 */
export function findUnderstood(
  text: string,
  answer: SearchAnswerView | undefined,
): Array<TypedStretch> {
  if (answer === undefined) return [];
  const { query, parts } = answer;
  return parts.filter(({ kind, start, end }) => {
    const isSameStretch = text.slice(start, end) === query.slice(start, end);
    const endsThere = /^(?![\p{L}\p{N}])/u.test(text.slice(end));
    return kind !== "word" && isSameStretch && endsThere;
  });
}

/** The letters that would finish the name being typed. */
export function findCompletion(text: string, answer: SearchAnswerView | undefined): string {
  const completed = answer?.completedQuery ?? "";
  const isStillTyped = completed.toLowerCase().startsWith(text.toLowerCase());
  return text !== "" && isStillTyped ? completed.slice(text.length) : "";
}

/** Tells whether a key that moves the caret on has no more text to move it through. */
export function isCaretAtEnd({ selectionStart, selectionEnd, value }: HTMLInputElement): boolean {
  return selectionStart === selectionEnd && selectionEnd === value.length;
}
