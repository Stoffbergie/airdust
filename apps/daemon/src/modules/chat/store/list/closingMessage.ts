const CLOSING_PHRASES =
  "ok|okay|k|cool|great|great stuff|awesome|amazing|perfect|lovely|nice|nice one|super|sweet|sure|sure thing|yes|yep|yeah|noted|done|all done|all good|all sorted|sorted|will do|got it|no problem|no worries|np|cheers|appreciate it|much appreciated|you're welcome|my pleasure|sounds good|looks good|see you|see you there|see you then|see you tomorrow|see you later|talk later|have a good one|have a good day|have a great day|have a good weekend|good night|lekker|reg so|geen probleem|goed so|sien jou";
const THANKS = "thanks|thank you|thanks for that|thanks for this|thx|dankie|baie dankie";
const EXTRA_WORDS =
  "so much|very much|a lot|again|then|sir|man|bro|dude|mate|boss|buddy|guys|all|everyone|team";
const CLOSING_WORDS = `(?:${CLOSING_PHRASES}|${THANKS})(?: (?:${EXTRA_WORDS}))*`;
/** Few enough that a long text cannot keep this busy. */
const MAX_BEFORE = 4;
/** Written with a capital, as another word can ask for something. */
const NAME = String.raw`(?-i:\p{Lu}\p{L}*)`;
const CLOSING_PART = new RegExp(
  `^(?:${CLOSING_WORDS} ){0,${String(MAX_BEFORE)}}(?:${CLOSING_WORDS}|(?:${THANKS}) ${NAME})$`,
  "iu",
);
const PART_ENDS = /[^\p{L}\p{N}\s'’?,]+/u;

function clean(text: string): string {
  return text.replace(/[\s,]+/g, " ").trim();
}

/** A comma can stand before a name, as in `Thanks, John`, or between two last words. */
function isClosingPart(part: string): boolean {
  if (CLOSING_PART.test(clean(part))) return true;
  const pieces = part.split(",").map(clean);
  return pieces.every((piece) => piece === "" || CLOSING_PART.test(piece));
}

/**
 * Whether a message only rounds off a conversation, as `All done, thanks` or a thumbs up. Every
 * part of it has to, so what also asks or tells something is no last word.
 */
export function isClosingMessage(text: string): boolean {
  const parts = text.replaceAll("’", "'").split(PART_ENDS);
  return text.trim() !== "" && parts.every((part) => clean(part) === "" || isClosingPart(part));
}
