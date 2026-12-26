const LONGEST_LEAD = 110;
const FEWEST_WORDS = 3;
const GREETING =
  "hi|hey|hello|dear|good (?:morning|afternoon|evening)|hoi|hallo|beste|geachte|goede(?:morgen|middag|navond)";
const TITLE = "\\b(?:dr|drs|ir|ing|mr|mrs|ms|prof|st|dhr|mevr|mw)";
const GREETING_RE = new RegExp(
  `^(?:${GREETING})\\b((?:(?<=${TITLE})\\.|[^,.!?:]){0,40})[,!]\\s+(?=\\S)`,
  "iu",
);
const GROUP_ADDRESSEE = /^(?:all|everyone|team|folks|there|allemaal|iedereen)$/i;
const TITLE_WORD = /^(?:dr|drs|ir|ing|mr|mrs|ms|prof|st|dhr|mevr|mw)\.?$/i;
const NAME_LINK = /^(?:van|de|den|der|ter|ten|&|and|en)$/;
const NAME_WORD = /^\p{Lu}[\p{L}'’-]*$/u;
/**
 * A full stop after a title, an dotted initial like `e.g.`, or a leading list number does not end a
 * sentence.
 */
const SENTENCE_RE = new RegExp(
  `^(.+?(?:[!?…]|(?<!${TITLE}|\\.\\p{L}|^\\d+)\\.)["”’)]*)\\s+(.*)$`,
  "isu",
);

function isAddressee(text: string): boolean {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  if (words.length === 1 && GROUP_ADDRESSEE.test(words[0] ?? "")) return true;
  if (words.length > 3) return false;
  return words.every((word, index) => {
    if (TITLE_WORD.test(word) || NAME_WORD.test(word)) return true;
    return index > 0 && index < words.length - 1 && NAME_LINK.test(word);
  });
}

function stripGreeting(text: string): string {
  const match = GREETING_RE.exec(text.slice(0, 80));
  if (match === null || !isAddressee(match[1] ?? "")) return text;
  return text.slice(match[0].length);
}

function takeSentence(text: string): { readonly sentence: string; readonly rest: string } {
  const head = text.slice(0, LONGEST_LEAD + 80);
  const tail = text.slice(head.length);
  const match = SENTENCE_RE.exec(head);
  if (match === null) return { sentence: text, rest: "" };
  return { sentence: match[1] ?? text, rest: `${match[2] ?? ""}${tail}` };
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
  let { sentence, rest } = takeSentence(stripGreeting(plain));
  while (
    rest !== "" &&
    sentence.length <= LONGEST_LEAD &&
    sentence.split(" ").length < FEWEST_WORDS
  ) {
    const next = takeSentence(rest);
    sentence = `${sentence} ${next.sentence}`;
    rest = next.rest;
  }
  if (sentence === "" || sentence.length > LONGEST_LEAD) return { lead: title, rest: plain };
  const lead = `${sentence.charAt(0).toUpperCase()}${sentence.slice(1)}`;
  return { lead: lead.replace(/(?<!\.)\.$/, ""), rest };
}
