/** A piece of code, and what kind of word it is when that has a colour. */
interface CodePart {
  /** Where it starts in the code. */
  readonly start: number;
  readonly text: string;
  readonly kind?: "word" | "text" | undefined;
}

const WORDS =
  "abstract|and|as|async|await|break|case|catch|class|const|continue|def|default|delete|do|elif|else|enum|except|export|extends|finally|fn|for|from|func|function|if|implements|import|in|interface|is|let|match|mut|namespace|new|not|or|package|private|protected|pub|public|raise|readonly|return|static|struct|switch|throw|try|type|use|var|while|with|yield";
const COLORED = new RegExp(
  `("(?:[^"\\\\\\n]|\\\\.)*"|'(?:[^'\\\\\\n]|\\\\.)*'|\`(?:[^\`\\\\]|\\\\.)*\`)|(?<![\\w$.-])(?:${WORDS})(?![\\w$-])`,
  "g",
);
/** Pasted sentences and logs have the same words in them, but not these. */
const LOOKS_LIKE_CODE = /[;{}]|=>|\w\(.*\)|^\s*(?:def|class|import|from|const|let|var)\s/m;

const PLAIN_TEXT = /^(?:none|plain|plain ?text|text|txt)$/i;
const SHORT_NAME = /^(?:css|html|json|php|sql|xml|yaml)$/i;

/** Names what code is written in, or nothing when nobody said or it is plain text. */
export function nameCodeLanguage(language: string | undefined): string | undefined {
  if (language === undefined || PLAIN_TEXT.test(language)) return undefined;
  if (SHORT_NAME.test(language)) return language.toUpperCase();
  return `${language.charAt(0).toUpperCase()}${language.slice(1)}`;
}

/** Finds the texts in quotes and the words of the language in code of any common language. */
export function colorCode(code: string, language?: string): ReadonlyArray<CodePart> {
  const isPlain = language !== undefined && PLAIN_TEXT.test(language);
  if (isPlain || !LOOKS_LIKE_CODE.test(code)) return [{ start: 0, text: code }];
  const parts: Array<CodePart> = [];
  let end = 0;
  for (const found of code.matchAll(COLORED)) {
    if (found.index > end) parts.push({ start: end, text: code.slice(end, found.index) });
    parts.push({
      start: found.index,
      text: found[0],
      kind: found[1] === undefined ? "word" : "text",
    });
    end = found.index + found[0].length;
  }
  if (end < code.length) parts.push({ start: end, text: code.slice(end) });
  return parts;
}
