const QUOTE_INTRO =
  /^(?:on|op|am|le|el|em|il)\s.{4,300}?\s(?:wrote|geskryf|schreef|schrieb|a écrit|escribió|escreveu|ha scritto)(?!\p{L}).{0,80}:$/iu;
const YEAR = /(?<!\d)20\d\d(?!\d)/;
const TIME = /(?<!\d)\d{1,2}[:.h]\d\d(?!\d)/;
const ADDRESS = /[^\s<>]@[^\s<>]/;
const INTRO_END = /:$/;
const SENTENCE_END = /[.!?]$/;
const ORIGINAL_MARK =
  /^[-_]{2,}\s*(?:original message|oorspronklike boodskap|oorspronkelijk bericht|ursprüngliche nachricht|message d'origine|mensaje original)\s*[-_]{2,}$/i;
const FORWARD_MARK =
  /^[-\s]*(?:forwarded message|begin forwarded message:?|doorgestuurd bericht)[-\s]*$/i;
const FORWARD_SUBJECT = /^\s*(?:fwd?|wg|tr|rv)\s*:/i;
const REPLY_SUBJECT = /^\s*(?:re|aw|antw|sv|vs|res|ref|r)\s*:/i;
const HEADER_FROM = /^\*?(?:from|van|von|de)\s*:\*?\s*\S/i;
const HEADER_DATE = /^\*?(?:sent|date|gestuur|verzonden|datum|gesendet|envoyé|enviado)\s*:/i;
const HEADER_SUBJECT = /^\*?(?:subject|onderwerp|betreff|objet|asunto)\s*:/i;
const HEADER_LINES = 6;
const HEADER_LINE = /^\*?[\p{L}][\p{L} -]{0,20}:/u;
const INTRO_LINES = 3;
const MIN_QUOTED_LINES = 3;

function isQuoted(line: string): boolean {
  return line.startsWith(">") && !line.startsWith(">=");
}

function isHeaderBlock(lines: ReadonlyArray<string>): boolean {
  const [first = "", ...others] = lines.filter((line) => line !== "").slice(0, HEADER_LINES);
  return (
    HEADER_FROM.test(first) &&
    others.some((line) => HEADER_DATE.test(line)) &&
    others.some((line) => HEADER_SUBJECT.test(line))
  );
}

/** Whether it starts with an introduction such as "On Monday, Millie wrote:", on one line or more. */
function startsWithIntro(lines: ReadonlyArray<string>): boolean {
  const lastAt = lines.findIndex((_, index) =>
    QUOTE_INTRO.test(lines.slice(0, index + 1).join(" ")),
  );
  const intro = lines.slice(0, lastAt + 1);
  const startsLater = intro.some((_, at) => at > 0 && QUOTE_INTRO.test(intro.slice(at).join(" ")));
  return lastAt >= 0 && !startsLater;
}

/**
 * Whether a quote starts right below, with who wrote it and when in between. In any language, that
 * is a line with a day or a time that ends in a colon.
 */
function introducesQuote(lines: ReadonlyArray<string>): boolean {
  const [first = ""] = lines;
  const quoteAt = lines.findIndex(isQuoted);
  if (quoteAt < 1 || !(YEAR.test(first) || TIME.test(first))) return false;
  const intro = lines.slice(0, quoteAt).join(" ").trim();
  const saysWho = ADDRESS.test(intro) || (YEAR.test(intro) && TIME.test(intro));
  const startsLater = lines.slice(1, quoteAt).some((_, index) => {
    const later = lines.slice(index + 1);
    return startsWithIntro(later) || introducesQuote(later);
  });
  const hasSentence = lines.slice(0, quoteAt - 1).some((line) => SENTENCE_END.test(line));
  return INTRO_END.test(intro) && saysWho && !startsLater && !hasSentence;
}

interface MailText {
  readonly lines: ReadonlyArray<string>;
  readonly isReply: boolean;
  /** The last quoted line with something of the mail itself below it, which answers it. */
  readonly lastAnsweredLine: number;
}

function findLastAnsweredLine(lines: ReadonlyArray<string>): number {
  const lastOwnLine = lines.findLastIndex((line) => line !== "" && !isQuoted(line));
  return lines.findLastIndex((line, index) => index < lastOwnLine && isQuoted(line));
}

/** Whether the mail below a mark or its headers is quoted, with answers in between. */
function isAnsweredInside({ lines, lastAnsweredLine }: MailText, index: number): boolean {
  const first = lines.findIndex((line, at) => at > index && line !== "" && !HEADER_LINE.test(line));
  return first >= 0 && first <= lastAnsweredLine && isQuoted(lines[first] ?? "");
}

function startsHistory(mail: MailText, index: number): boolean {
  const { lines, isReply, lastAnsweredLine } = mail;
  const line = lines[index] ?? "";
  if (ORIGINAL_MARK.test(line)) return !isAnsweredInside(mail, index);
  if (HEADER_FROM.test(line)) {
    const isHeader = isReply && isHeaderBlock(lines.slice(index, index + 2 * HEADER_LINES));
    return isHeader && !isAnsweredInside(mail, index);
  }
  if (index <= lastAnsweredLine) return false;
  if (startsWithIntro(lines.slice(index, index + INTRO_LINES))) return true;
  if (introducesQuote(lines.slice(index, index + INTRO_LINES + 1))) return true;
  if (!isReply || lastAnsweredLine >= 0 || !isQuoted(line)) return false;
  return lines.slice(index).filter(isQuoted).length >= MIN_QUOTED_LINES;
}

/**
 * Finds the line where the earlier mails start that a mail repeats below its own text. There is
 * none in a mail that passes one on, has answers between quoted lines, or only quotes.
 */
export function findHistoryStart(
  written: ReadonlyArray<string>,
  isReply: boolean,
): number | undefined {
  const lines = written.map((line) => line.trim());
  const mail = { lines, isReply, lastAnsweredLine: findLastAnsweredLine(lines) };
  const start = lines.findIndex((_, index) => startsHistory(mail, index));
  const own = lines.slice(0, Math.max(start, 0));
  const isEmpty = own.every((line) => line === "");
  return isEmpty || own.some((line) => FORWARD_MARK.test(line)) ? undefined : start;
}

/** Whether a subject says that the mail passes another one on. */
export const isForwardSubject = (subject: string): boolean => FORWARD_SUBJECT.test(subject);

/**
 * Leaves out the earlier mails a mail repeats below its own text. What a mail forwards stays, and
 * so do quoted lines with answers in between and a few quoted lines without an introduction.
 */
export function withoutHistory(text: string, subject: string): string {
  if (isForwardSubject(subject)) return text;
  const lines = text.split("\n");
  const start = findHistoryStart(lines, REPLY_SUBJECT.test(subject));
  return start === undefined ? text : lines.slice(0, start).join("\n").trimEnd();
}

const withoutSpaces = (text: string) => text.replaceAll(/\s+/g, "");

/** Whether a mail answers another one or passes one on, so that it can repeat what others wrote. */
export function repeatsOtherMail(text: string, subject: string): boolean {
  const hasMark = text.split("\n").some((line) => FORWARD_MARK.test(line.trim()));
  const hasPrefix = isForwardSubject(subject) || REPLY_SUBJECT.test(subject);
  const hasQuote = withoutSpaces(withoutHistory(text, subject)) !== withoutSpaces(text);
  return hasMark || hasPrefix || hasQuote;
}
