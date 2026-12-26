const LONGEST_LEAD = 110;
const FEWEST_WORDS = 3;
const GREETING =
  "hi|hey|hello|dear|good (?:morning|afternoon|evening)|hoi|hallo|beste|geachte|goede(?:morgen|middag|navond)";
const TITLE = "\\b(?:dr|drs|ir|ing|mr|mrs|ms|prof|st|dhr|mevr|mw)";
const GREETING_RE = new RegExp(
  `^(?:${GREETING})\\b(?:(?<=${TITLE})\\.|[^,.!?:]){0,40}(?:(?<!${TITLE})\\.|[,!])\\s+(?=\\S)`,
  "iu",
);
/** A full stop after a title, a single letter or a number does not end a sentence. */
const SENTENCE_RE = new RegExp(
  `^(.+?(?:[!?…]|(?<!${TITLE}|\\b\\p{L}|\\b\\d+)\\.)["”’)]*)\\s+(.*)$`,
  "isu",
);

function takeSentence(text: string): { readonly sentence: string; readonly rest: string } {
  const [, sentence = text, rest = ""] = SENTENCE_RE.exec(text) ?? [];
  return { sentence, rest };
}

/**
 * Splits a message into what it starts with and the rest, without its greeting. A first sentence of
 * a word or two takes the next one along. The title leads when that is too long to do so.
 */
export function splitLead(
  title: string,
  text: string,
): { readonly lead: string; readonly rest: string } {
  const plain = text.replaceAll(/\s+/g, " ").trim();
  let { sentence, rest } = takeSentence(plain.replace(GREETING_RE, ""));
  while (rest !== "" && sentence.split(" ").length < FEWEST_WORDS) {
    const next = takeSentence(rest);
    sentence = `${sentence} ${next.sentence}`;
    rest = next.rest;
  }
  if (sentence === "" || sentence.length > LONGEST_LEAD) return { lead: title, rest: plain };
  const lead = `${sentence.charAt(0).toUpperCase()}${sentence.slice(1)}`;
  return { lead: lead.replace(/(?<!\.)\.$/, ""), rest };
}
