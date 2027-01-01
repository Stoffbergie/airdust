import type { WrittenText } from "@airdust/contracts";
import { readMarkdown } from "@airdust/shared/writing/writtenMarkdown";
import {
  joinWritten,
  listPictureIds,
  readPlainText,
  toPlainText,
} from "@airdust/shared/writing/writtenText";

/** The text of an unfinished message. */
export interface DraftText {
  readonly text: string;
  /** How it is formatted. A draft from an older version has only its text. */
  readonly written?: WrittenText | undefined;
}

/** What an older version of the text means: mail was written with Markdown, chats were not. */
export type OldTextFormat = "markdown" | "plain";

/** Whether there is a word, sign or emoji in it, rather than only empty lines. */
export function hasWords(written: WrittenText): boolean {
  return written.some(({ spans }) => spans.some(({ text }) => text.trim().length > 0));
}

/** Whether there is anything in it, a picture included. */
export function hasContent(written: WrittenText): boolean {
  return hasWords(written) || listPictureIds(written).length > 0;
}

/** Whether underlined text arrives that way, which WhatsApp has no sign for. */
export function canUnderline(accountId: string | undefined): boolean {
  return accountId?.startsWith("whatsapp:") !== true;
}

export function withoutUnderline(written: WrittenText): WrittenText {
  return written.map((line) => ({
    ...line,
    spans: line.spans.map((span) => ({ ...span, underline: undefined })),
  }));
}

/** Leaves the pictures out, and the lines that held nothing else. */
export function withoutPictures(written: WrittenText): WrittenText {
  return written
    .filter((line) => hasWords([line]) || listPictureIds([line]).length === 0)
    .map((line) => ({
      ...line,
      spans: line.spans.filter(({ fileId }) => fileId === undefined),
    }));
}

export function toDraftText(written: WrittenText): DraftText {
  return written.length < 2 && !hasContent(written)
    ? { text: "", written: undefined }
    : { text: toPlainText(written), written };
}

export function readDraftText(draft: DraftText, oldFormat: OldTextFormat): WrittenText {
  if (draft.written !== undefined) return draft.written;
  if (draft.text.length === 0) return [];
  return oldFormat === "markdown" ? readMarkdown(draft.text) : readPlainText(draft.text);
}

/** Puts one text above another, keeping how both are formatted. */
export function joinDraftTexts(
  parts: ReadonlyArray<DraftText>,
  oldFormat: OldTextFormat,
): DraftText {
  const filled = parts.filter(({ text, written = [] }) => text.length > 0 || hasContent(written));
  const [first] = filled;
  if (filled.length < 2) return { text: first?.text ?? "", written: first?.written };
  return toDraftText(joinWritten(filled.map((part) => readDraftText(part, oldFormat))));
}

/** Lists what a text says and how it looks, whatever order its parts were stored in. */
function describeWritten(written: WrittenText | undefined): string {
  const lines = written?.map(({ kind, spans }) => [
    kind,
    spans.map(({ text, bold, italic, underline, href, mentionId, emoji, fileId }) => [
      text,
      bold === true,
      italic === true,
      underline === true,
      href,
      mentionId,
      emoji,
      fileId,
    ]),
  ]);
  return JSON.stringify(lines ?? null);
}

export function isSameDraftText(a: DraftText, b: DraftText): boolean {
  return a.text === b.text && describeWritten(a.written) === describeWritten(b.written);
}

/** The text of a draft the way the daemon takes it, read the way its box shows it. */
export function toSentText(
  draft: DraftText,
  oldFormat: OldTextFormat,
): {
  readonly body: string;
  readonly written: WrittenText | undefined;
} {
  const isEmpty = draft.text.length === 0 && !hasContent(draft.written ?? []);
  const written = isEmpty ? undefined : readDraftText(draft, oldFormat);
  return { body: draft.text.trim(), written };
}
