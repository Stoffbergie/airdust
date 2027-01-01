import type { ChatTextSpan } from "@airdust/contracts";
import { splitWebLinks } from "@airdust/shared/links/webLinks";

import type { ChatBodyBuilder } from "../chat/messages/chatBody.ts";

type SpanStyle = Omit<ChatTextSpan, "text">;
type ProseKind = "text" | "quote";
/** What to show for the number that stands for someone in the text. */
export type MentionedPeople = ReadonlyMap<string, ChatTextSpan>;

interface StyledText {
  readonly text: string;
  readonly style: SpanStyle;
  readonly mentioned: MentionedPeople;
}

const CODE_BLOCK_RE = /```([\s\S]+?)```/;
/** People who are mentioned, one right behind the other. An `@` inside a word is not one. */
const MENTIONS_RE = /(?<![\p{L}\p{N}])((?:@\d+)+)(?![\p{L}\p{N}])/u;
const NEXT_MENTION_RE = /(?=@)/;
const QUOTED_LINE_RE = /^> ?(.*)$/;
/** Words between two of the same signs, which are not inside a word themselves. */
const STYLED_RE = /(?<![\p{L}\p{N}])([*_~`])(?=\S)(.+?)(?<=\S)\1(?![\p{L}\p{N}])/u;
/** Signs right behind an address, which end what was marked together with it. */
const CLOSING_SIGNS_RE = /[*_~]*$/;
/** Looking for signs takes ever longer in a longer line, so a line this long stays as it is. */
const MAX_STYLED_LINE = 4000;
const STYLES: Readonly<Record<string, SpanStyle>> = {
  "*": { bold: true },
  _: { italic: true },
  "~": { strike: true },
  "`": { code: true },
};

function appendWords(
  body: ChatBodyBuilder,
  kind: ProseKind,
  { text, style, mentioned }: StyledText,
): void {
  for (const piece of splitWebLinks(text)) {
    if (piece.href !== undefined) {
      body.append(kind, piece.text, { ...style, href: piece.href });
      continue;
    }
    const parts = piece.text
      .split(MENTIONS_RE)
      .flatMap((part, index) => (index % 2 === 1 ? part.split(NEXT_MENTION_RE) : [part]));
    for (const part of parts) {
      const { text: words, ...look } = mentioned.get(part) ?? { text: part };
      body.append(kind, words, { ...style, ...look });
    }
  }
}

/** Finds the next words between two signs. A sign inside an address belongs to the address. */
function findStyled(text: string): RegExpExecArray | null {
  if (text.length > MAX_STYLED_LINE) return null;
  const withoutAddresses = splitWebLinks(text).map((piece) => {
    if (piece.href === undefined) return piece.text;
    const [closingSigns = ""] = CLOSING_SIGNS_RE.exec(piece.text) ?? [];
    return "x".repeat(piece.text.length - closingSigns.length) + closingSigns;
  });
  return STYLED_RE.exec(withoutAddresses.join(""));
}

function appendLine(body: ChatBodyBuilder, kind: ProseKind, line: StyledText): void {
  let rest = line.text;
  let styled = findStyled(rest);
  while (styled !== null) {
    const [{ length }, sign = ""] = styled;
    const end = styled.index + length;
    const words = rest.slice(styled.index + 1, end - 1);
    const inner = { ...line, text: words, style: { ...line.style, ...STYLES[sign] } };
    appendWords(body, kind, { ...line, text: rest.slice(0, styled.index) });
    if (sign === "`") body.append(kind, words, inner.style);
    else appendLine(body, kind, inner);
    rest = rest.slice(end);
    styled = findStyled(rest);
  }
  appendWords(body, kind, { ...line, text: rest });
}

/** Adds the text of a message the way WhatsApp shows it, with its signs turned into looks. */
export function appendWhatsAppText(
  body: ChatBodyBuilder,
  text: string,
  mentioned: MentionedPeople,
): void {
  text.split(CODE_BLOCK_RE).forEach((part, index) => {
    if (index % 2 === 1) {
      body.startCode();
      body.append("code", part);
      return;
    }
    for (const line of part.split("\n")) {
      const quoted = QUOTED_LINE_RE.exec(line)?.[1];
      const kind = quoted === undefined ? "text" : "quote";
      if (kind === "quote") body.startTypedQuote();
      appendLine(body, kind, { text: quoted ?? line, style: {}, mentioned });
      body.append(kind, "\n");
    }
  });
}
