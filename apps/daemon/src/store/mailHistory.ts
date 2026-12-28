const QUOTE_INTRO =
  /^(?:on|op|am|le|el|em|il)\s.{4,300}?\s(?:wrote|geskryf|schreef|schrieb|a écrit|escribió|escreveu|ha scritto)(?!\p{L}).{0,80}:$/iu;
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
const INTRO_LINES = 3;

function isQuoted(line: string): boolean {
  return line.startsWith(">");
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
  return lines.some((_, index) => QUOTE_INTRO.test(lines.slice(0, index + 1).join(" ")));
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

function startsHistory({ lines, isReply, lastAnsweredLine }: MailText, index: number): boolean {
  const line = lines[index] ?? "";
  if (ORIGINAL_MARK.test(line)) return true;
  if (HEADER_FROM.test(line)) {
    return isReply && isHeaderBlock(lines.slice(index, index + 2 * HEADER_LINES));
  }
  if (index <= lastAnsweredLine) return false;
  return isQuoted(line) || startsWithIntro(lines.slice(index, index + INTRO_LINES));
}

/**
 * Leaves out the earlier mails a mail repeats below its own text. What a mail forwards stays, and
 * so do quoted lines with answers in between.
 */
export function withoutHistory(text: string, subject: string): string {
  if (FORWARD_SUBJECT.test(subject)) return text;
  const written = text.split("\n");
  const lines = written.map((line) => line.trim());
  const mail = {
    lines,
    isReply: REPLY_SUBJECT.test(subject),
    lastAnsweredLine: findLastAnsweredLine(lines),
  };
  const start = lines.findIndex((_, index) => startsHistory(mail, index));
  const own = start < 0 ? written : written.slice(0, start);
  const lastLine = own.findLast((line) => line.trim() !== "");
  if (lastLine === undefined || FORWARD_MARK.test(lastLine)) return text;
  return own.join("\n").trimEnd();
}
