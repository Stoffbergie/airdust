const EXCERPT_LENGTH = 200;
const HALF_CHARACTER_AT_END = /[\uD800-\uDBFF]$/;
/** Where a mail as plain text had a picture, such as `[cid:image001.png@01DD]`, also cut off. */
const PICTURE_PLACE = /(?<![ \t])[ \t]*\[cid:[^[\]\s]*(?:\]|$)/gi;
const BLANK_RUN = /(?:[\s\u00AD\u200B-\u200D\u2060\uFEFF]|\u034F)+/g;
const INVISIBLE = /[\u00AD\u200B-\u200D\u2060\uFEFF]|\u034F/g;
const JOINERS = new Set(["\u200C", "\u200D"]);

/** Which part of a list to give. */
export interface Page {
  readonly offset: number;
  readonly limit: number;
}

/** One part of a list, and where the next one starts when there is more. */
export interface PageOf<Item> {
  readonly items: Array<Item>;
  readonly nextOffset: number | undefined;
}

/** Takes one page from a list that has at least one more than the page needs, when there is more. */
export function takePage<Item>(all: ReadonlyArray<Item>, { offset, limit }: Page): PageOf<Item> {
  const end = offset + limit;
  return { items: all.slice(offset, end), nextOffset: all.length > end ? end : undefined };
}

/** Removes the invisible characters newsletters fill space with. A joiner within an emoji stays. */
export function withoutPadding(text: string): string {
  return text.replace(PICTURE_PLACE, " ").replace(BLANK_RUN, (run) => {
    const space = run.replace(INVISIBLE, "");
    if (space === run || JOINERS.has(run)) return run;
    return space.includes("\n") ? "\n" : space.slice(0, 1);
  });
}

/** Shortens a text for a list. `read` gives all of it. */
export function excerpt(text: string, length = EXCERPT_LENGTH): string {
  const clean = withoutPadding(text).trim();
  if (clean.length <= length) return clean;
  return `${clean.slice(0, length).replace(HALF_CHARACTER_AT_END, "").trimEnd()}…`;
}
