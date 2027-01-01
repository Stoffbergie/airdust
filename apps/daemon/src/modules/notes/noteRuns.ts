import type { NoteSpan } from "@airdust/contracts";

import {
  decodeProtobufText,
  readNestedMessage,
  readProtobufFields,
} from "../../formats/protobufReader.ts";

const ATTACHMENT_CHARACTER = "\ufffc";
const FONT_WEIGHTS = { bold: 1, italic: 2, boldItalic: 3 };
const PLAIN_STYLE: NoteParagraphStyle = {
  name: -1,
  indent: 0,
  isQuote: false,
  checklistItem: undefined,
};

/** Something placed inside a note's text: a table, tag, mention, drawing or file. */
export interface NoteAttachmentRef {
  readonly id: string;
  readonly typeUti: string;
}

/** How Apple Notes styles a line. `name` is its number for headings, lists and code. */
export interface NoteParagraphStyle {
  readonly name: number;
  readonly indent: number;
  readonly isQuote: boolean;
  readonly checklistItem: { readonly isDone: boolean } | undefined;
}

type SpanFormat = Omit<NoteSpan, "text">;

interface TextRun {
  readonly start: number;
  readonly end: number;
  readonly style: NoteParagraphStyle;
  readonly format: SpanFormat;
  readonly attachment: NoteAttachmentRef | undefined;
}

/** A stretch of text on one line, or something placed between the words. */
export type NotePiece = { readonly span: NoteSpan } | { readonly attachment: NoteAttachmentRef };

/** One line of styled text. */
export interface NoteLine {
  readonly style: NoteParagraphStyle;
  readonly pieces: ReadonlyArray<NotePiece>;
}

function readParagraphStyle(bytes: Uint8Array): NoteParagraphStyle {
  const fields = readProtobufFields(bytes);
  const checklist = fields.find((entry) => entry.field === 5);
  return {
    name: fields.find((entry) => entry.field === 1)?.value ?? -1,
    indent: fields.find((entry) => entry.field === 4)?.value ?? 0,
    isQuote: fields.some((entry) => entry.field === 8 && entry.value !== 0),
    checklistItem:
      checklist === undefined
        ? undefined
        : {
            isDone: readProtobufFields(checklist.bytes).some(
              (entry) => entry.field === 2 && entry.value !== 0,
            ),
          },
  };
}

function readFormat(fields: ReturnType<typeof readProtobufFields>): SpanFormat {
  const numberOf = (field: number) => fields.find((entry) => entry.field === field)?.value ?? 0;
  const weight = numberOf(5);
  const href = decodeProtobufText(readNestedMessageOf(fields, 9)).trim();
  return {
    ...(weight === FONT_WEIGHTS.bold || weight === FONT_WEIGHTS.boldItalic ? { bold: true } : {}),
    ...(weight === FONT_WEIGHTS.italic || weight === FONT_WEIGHTS.boldItalic
      ? { italic: true }
      : {}),
    ...(numberOf(6) === 0 ? {} : { underline: true }),
    ...(numberOf(7) === 0 ? {} : { strike: true }),
    ...(numberOf(14) === 0 ? {} : { highlight: true }),
    ...(href === "" ? {} : { href }),
  };
}

function readNestedMessageOf(
  fields: ReturnType<typeof readProtobufFields>,
  field: number,
): Uint8Array {
  return fields.find((entry) => entry.field === field)?.bytes ?? new Uint8Array(0);
}

function readTextRun(bytes: Uint8Array, start: number): TextRun {
  const fields = readProtobufFields(bytes);
  const style = fields.find((entry) => entry.field === 2);
  const attachment = fields.find((entry) => entry.field === 12);
  return {
    start,
    end: start + (fields.find((entry) => entry.field === 1)?.value ?? 0),
    style: style === undefined ? PLAIN_STYLE : readParagraphStyle(style.bytes),
    format: readFormat(fields),
    attachment:
      attachment === undefined
        ? undefined
        : {
            id: decodeProtobufText(readNestedMessage(attachment.bytes, 1)),
            typeUti: decodeProtobufText(readNestedMessage(attachment.bytes, 2)),
          },
  };
}

function toPiece(text: string, run: TextRun | undefined): NotePiece {
  if (run?.attachment !== undefined && text === ATTACHMENT_CHARACTER) {
    return { attachment: run.attachment };
  }
  const words = text.replaceAll(ATTACHMENT_CHARACTER, "[attachment]").replaceAll("\u2028", "\n");
  return { span: { text: words, ...run?.format } };
}

/** Reads styled text as lines, or returns undefined when there is no text at all. */
export function readStyledLines(message: Uint8Array): Array<NoteLine> | undefined {
  const fields = readProtobufFields(message);
  const textField = fields.find((entry) => entry.field === 2);
  if (textField === undefined) return undefined;
  const runs: Array<TextRun> = [];
  for (const entry of fields) {
    if (entry.field === 5) runs.push(readTextRun(entry.bytes, runs.at(-1)?.end ?? 0));
  }
  let lineStart = 0;
  let runIndex = 0;
  return decodeProtobufText(textField.bytes)
    .split("\n")
    .map((line) => {
      const lineEnd = lineStart + line.length;
      while ((runs[runIndex]?.end ?? Infinity) <= lineStart) runIndex += 1;
      const style = runs[runIndex]?.style ?? PLAIN_STYLE;
      const pieces: Array<NotePiece> = [];
      for (let position = lineStart; position < lineEnd;) {
        while ((runs[runIndex]?.end ?? Infinity) <= position) runIndex += 1;
        const run = runs[runIndex];
        const end = Math.min(run?.end ?? lineEnd, lineEnd);
        pieces.push(toPiece(line.slice(position - lineStart, end - lineStart), run));
        position = end;
      }
      lineStart = lineEnd + 1;
      return { style, pieces };
    });
}

function hasSameFormat(a: NoteSpan, b: NoteSpan): boolean {
  return (
    a.bold === b.bold &&
    a.italic === b.italic &&
    a.underline === b.underline &&
    a.strike === b.strike &&
    a.highlight === b.highlight &&
    a.href === b.href
  );
}

/** Joins words that look the same into one span. */
export function joinSpans(spans: ReadonlyArray<NoteSpan>): Array<NoteSpan> {
  const joined: Array<NoteSpan> = [];
  for (const span of spans) {
    const last = joined.at(-1);
    if (span.text === "") continue;
    if (last !== undefined && hasSameFormat(last, span)) {
      joined[joined.length - 1] = { ...last, text: last.text + span.text };
    } else {
      joined.push(span);
    }
  }
  return joined;
}
