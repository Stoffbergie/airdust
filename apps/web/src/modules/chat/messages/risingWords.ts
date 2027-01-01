// @effect-diagnostics globalDate:off
import { type RefObject, useLayoutEffect, useRef } from "react";

import { isMotionReduced, MOVE_EASING } from "../../../ui/behaviour/motion.ts";

/**
 * Marks text whose words rise one after the other when its message was just sent. It stands alone
 * in a `relative` element, which is where its moving copy goes.
 */
const RISING_TEXT = "data-rising-text";

/** What stands beside such text in the same message, like a picture or a file. */
const RISING_PARTS = `[data-rising-parts] > :not(:has(> [${RISING_TEXT}]))`;

/** Spaces, and the place after a hyphen or dash, where a line may break as well. */
const WORD_ENDS = /(\s+|(?<=[-\u2010-\u2014]))/;
const JUST_WRITTEN_MS = 1_000;
const FIRST_WORD_AT_MS = 110;
const LAST_WORD_WITHIN_MS = 210;
const WORD_STEP_MS = 26;
const RISE_MS = 200;
const MOST_MOVING_WORDS = 40;
const LONGEST_WORD = 24;

const RISE: ReadonlyArray<Keyframe> = [
  { opacity: 0, transform: "translateY(9px)" },
  { opacity: 1, transform: "none" },
];
const APPEAR: ReadonlyArray<Keyframe> = [{ opacity: 0 }, { opacity: 1 }];

interface Word {
  readonly element: HTMLElement;
  readonly canMove: boolean;
}

function play(element: Element, frames: ReadonlyArray<Keyframe>, timing: KeyframeEffectOptions) {
  return element.animate([...frames], { easing: MOVE_EASING, fill: "backwards", ...timing });
}

/** A word that moves is a box of its own, which a line under or through the text skips. */
function wrapWord(text: string, canMove: boolean): Word {
  const element = document.createElement("span");
  if (canMove) Object.assign(element.style, { display: "inline-block", textDecoration: "inherit" });
  element.textContent = text;
  return { element, canMove };
}

/**
 * Puts every word in an element of its own. What follows the first {@link MOST_MOVING_WORDS} stays
 * together, and a word that may break over two lines only fades in, as does a link.
 */
function splitIntoWords(text: HTMLElement): ReadonlyArray<Word> {
  const words: Array<Word> = [];
  const walker = document.createTreeWalker(text, NodeFilter.SHOW_TEXT);
  const nodes: Array<Node> = [];
  while (walker.nextNode() !== null) nodes.push(walker.currentNode);
  for (const node of nodes) {
    const isLink = node.parentElement?.closest("a") !== null;
    const parts = (node.textContent ?? "").split(WORD_ENDS);
    const pieces: Array<string | HTMLElement> = [];
    for (const [index, part] of parts.entries()) {
      if (part === "") continue;
      if (words.length >= MOST_MOVING_WORDS) {
        const rest = wrapWord(parts.slice(index).join(""), false);
        words.push(rest);
        pieces.push(rest.element);
        break;
      }
      if (/^\s/.test(part)) {
        pieces.push(part);
        continue;
      }
      const word = wrapWord(part, !isLink && part.length <= LONGEST_WORD);
      words.push(word);
      pieces.push(word.element);
    }
    (node as ChildNode).replaceWith(...pieces);
  }
  return words;
}

/** Lays a copy over the text, so that React keeps the text it drew. */
function coverWithCopy(text: HTMLElement): HTMLElement {
  const copy = text.cloneNode(true) as HTMLElement;
  copy.removeAttribute(RISING_TEXT);
  copy.setAttribute("aria-hidden", "true");
  copy.inert = true;
  Object.assign(copy.style, { position: "absolute", inset: "0" });
  return copy;
}

function raiseText(text: HTMLElement): () => void {
  const copy = coverWithCopy(text);
  const words = splitIntoWords(copy);
  text.after(copy);
  const step = Math.min(WORD_STEP_MS, LAST_WORD_WITHIN_MS / Math.max(1, words.length));
  for (const [index, { element, canMove }] of words.entries()) {
    const delay = FIRST_WORD_AT_MS + index * step;
    play(element, canMove ? RISE : APPEAR, { duration: RISE_MS, delay });
  }
  const duration = FIRST_WORD_AT_MS + words.length * step + RISE_MS;
  const hidden = text.animate([{ opacity: 0 }, { opacity: 0 }], { duration });
  hidden.addEventListener("finish", () => copy.remove());
  return () => {
    hidden.cancel();
    copy.remove();
  };
}

/** Fades a message in, with the words of its marked texts rising one after the other. */
function raiseMessage(message: HTMLElement): () => void {
  if (isMotionReduced()) {
    const fade = message.animate([...APPEAR], { duration: 140, easing: "ease-out" });
    return () => fade.cancel();
  }
  const fade = play(message, APPEAR, { duration: 140, delay: 60, easing: "ease-out" });
  for (const part of message.querySelectorAll(RISING_PARTS)) {
    play(part, RISE, { duration: RISE_MS, delay: FIRST_WORD_AT_MS });
  }
  const texts = [...message.querySelectorAll<HTMLElement>(`[${RISING_TEXT}]`)];
  const stops = texts.map(raiseText);
  return () => {
    fade.cancel();
    for (const stop of stops) stop();
  };
}

/**
 * Shows a message that was written here just now with its words rising one after the other. A
 * message that arrives meanwhile does not cut that short.
 */
export function useRisingWords(
  messageRef: RefObject<HTMLElement | null>,
  { isSending, writtenAtMs }: { readonly isSending: boolean; readonly writtenAtMs: number },
): void {
  const wasSending = useRef(false);
  const stop = useRef<() => void>(undefined);
  useLayoutEffect(() => {
    const isNew = isSending && !wasSending.current;
    wasSending.current = isSending;
    const isJustWritten = Date.now() - writtenAtMs < JUST_WRITTEN_MS;
    if (!isNew || !isJustWritten || messageRef.current === null) return;
    stop.current?.();
    stop.current = raiseMessage(messageRef.current);
  }, [isSending, writtenAtMs, messageRef]);
  useLayoutEffect(
    () => () => {
      wasSending.current = false;
      stop.current?.();
    },
    [],
  );
}
