import { type RefObject, useEffect } from "react";

import type { WrittenSpan } from "@airdust/contracts";
import { findCountryFlag } from "@airdust/shared/emoji/countryFlag";

import {
  findLine,
  insertWritten,
  selectionIn,
  selectRange,
} from "../writing/editor/writtenEditing.ts";
import { readCachedOwnEmojiCatalog } from "./ownEmoji.ts";

const SMILEYS = new Map(
  Object.entries({
    ":)": "🙂",
    ":-)": "🙂",
    ":(": "🙁",
    ":-(": "🙁",
    ":D": "😄",
    ":-D": "😄",
    ";)": "😉",
    ";-)": "😉",
    ":P": "😛",
    ":-P": "😛",
    ":O": "😮",
    ":-O": "😮",
    ":/": "😕",
    ":-/": "😕",
    ":|": "😐",
    ":-|": "😐",
    ":*": "😘",
    ":-*": "😘",
    ":'(": "😢",
    ">:(": "😠",
    "B-)": "😎",
    XD: "😆",
    "<3": "❤️",
    "</3": "💔",
  }),
);
const NAME_RE = /^:(?<name>[a-z0-9_+'-]+):$/;
const LAST_WORD_RE = /\S+$/;
const LETTER_START_RE = /^[\p{L}\p{N}]/u;
const LETTER_END_RE = /[\p{L}\p{N}]$/u;

let standardNames: ReadonlyMap<string, string> = new Map();

/** Loads the names of the standard emoji, such as `tada`, the usual name of each first. */
export async function loadStandardNames(): Promise<ReadonlyMap<string, string>> {
  if (standardNames.size > 0) return standardNames;
  const { SLACK_EMOJI_NAMES } = await import("@airdust/shared/emoji/emojiNames");
  const words = SLACK_EMOJI_NAMES.split(/\s+/);
  standardNames = new Map(
    words.flatMap((name, index) => (index % 2 === 0 ? [[name, words[index + 1] ?? ""]] : [])),
  );
  return standardNames;
}

function findEmoji(word: string, accountId: string | undefined): WrittenSpan | undefined {
  const smiley = SMILEYS.get(word);
  if (smiley !== undefined) return { text: smiley };
  const name = NAME_RE.exec(word)?.groups?.["name"];
  if (name === undefined) return undefined;
  if (readCachedOwnEmojiCatalog(accountId ?? "").names.has(name)) {
    return { text: word, emoji: name };
  }
  const standard = standardNames.get(name) ?? findCountryFlag(name);
  return standard === undefined ? undefined : { text: standard };
}

/** The text of the line up to the cursor. It starts anew behind a line break or a picture. */
function readTextBefore(box: HTMLElement, cursor: Range): string {
  const line = findLine(box, cursor);
  const before = cursor.cloneRange();
  before.setStart(line, 0);
  for (const gap of line.querySelectorAll("br, img")) {
    if (cursor.comparePoint(gap, 0) < 0) before.setStartAfter(gap);
  }
  return before.toString();
}

/** Whether the cursor is between ``` and the one that ends the code, which can be lines away. */
function isInCodeBlock(box: HTMLElement, cursor: Range): boolean {
  const before = cursor.cloneRange();
  before.setStart(box, 0);
  return before.toString().split("```").length % 2 === 0;
}

/** The word right before the cursor, unless it is in a link or in code. */
export function readTypedWord(
  box: HTMLElement | null,
): { readonly word: string; readonly range: Range } | undefined {
  const cursor = box === null ? undefined : selectionIn(box);
  const node = cursor?.startContainer;
  if (box === null || cursor?.collapsed !== true || !(node instanceof Text)) return undefined;
  const text = readTextBefore(box, cursor);
  const word = LAST_WORD_RE.exec(text)?.[0] ?? "";
  const isInLink = node.parentElement?.closest("a") instanceof HTMLElement;
  const isInCode = text.split("`").length % 2 === 0;
  const isWholeWord =
    word.length <= cursor.startOffset && !LETTER_START_RE.test(node.data.slice(cursor.startOffset));
  if (!isWholeWord || isInLink || isInCode || isInCodeBlock(box, cursor)) return undefined;
  const range = cursor.cloneRange();
  range.setStart(node, cursor.startOffset - word.length);
  return { word, range };
}

/** Puts an emoji in place of the word before the cursor that stands for one, which it returns. */
function replaceLastWord(box: HTMLElement): string | undefined {
  const typed = readTypedWord(box);
  const emoji = typed && findEmoji(typed.word, box.dataset["accountId"]);
  if (typed === undefined || emoji === undefined) return undefined;
  selectRange(typed.range);
  insertWritten(box, [{ kind: "text", spans: [emoji] }]);
  return typed.word;
}

function isTyped({ inputType, data, isComposing }: InputEvent): boolean {
  return inputType === "insertText" && data?.length === 1 && !isComposing;
}

/**
 * Turns a typed `:)` or `:tada:` into its emoji at once. Backspace right behind it brings back what
 * was typed, and so does Undo. Typing on does too when it was the start of a word, as in `<30`.
 */
export function useTypedEmoji(boxRef: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const box = boxRef.current;
    if (box === null) return undefined;
    let placeBehind: Range | undefined;
    let replacedWord = "";
    const isRightBehind = () => {
      const cursor = selectionIn(box);
      return (
        placeBehind !== undefined &&
        cursor?.collapsed === true &&
        cursor.startContainer === placeBehind.startContainer &&
        cursor.startOffset === placeBehind.startOffset
      );
    };
    const onBeforeInput = (event: InputEvent) => {
      const isTakingBack = event.inputType === "deleteContentBackward";
      const isWordGoingOn =
        event.inputType === "insertText" &&
        LETTER_END_RE.test(replacedWord) &&
        LETTER_START_RE.test(event.data ?? "");
      if (!(isTakingBack || isWordGoingOn) || !isRightBehind()) return;
      if (isTakingBack) event.preventDefault();
      document.execCommand("undo");
    };
    const onInput = (event: Event) => {
      if (!(event instanceof InputEvent)) return;
      const isTakenBack = event.inputType === "historyUndo" && placeBehind !== undefined;
      placeBehind = undefined;
      if (isTakenBack) window.getSelection()?.collapseToEnd();
      if (!isTyped(event)) return;
      if (event.data === ":") void loadStandardNames();
      const replaced = replaceLastWord(box);
      if (replaced === undefined) return;
      replacedWord = replaced;
      placeBehind = selectionIn(box)?.cloneRange();
    };
    box.addEventListener("beforeinput", onBeforeInput);
    box.addEventListener("input", onInput);
    return () => {
      box.removeEventListener("beforeinput", onBeforeInput);
      box.removeEventListener("input", onInput);
    };
  }, [boxRef]);
}
