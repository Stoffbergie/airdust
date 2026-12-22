import * as NodeZlib from "node:zlib";

import { decodeProtobufText, readNestedMessage, readProtobufFields } from "./protobufReader.ts";

const ATTACHMENT_CHARACTER = "\ufffc";
const LIST_STYLES = { bullet: 100, dash: 101, number: 102 };

/** Something placed inside a note's text: a table, tag, mention, drawing or file. */
export interface NoteAttachmentRef {
  readonly id: string;
  readonly typeUti: string;
}

/** Plain text of one note, with its checklist progress. */
export interface DecodedNoteContent {
  readonly text: string;
  readonly checklistDone: number;
  readonly checklistTotal: number;
}

interface ParagraphStyle {
  readonly listStyle: number;
  readonly indent: number;
  readonly checklistItem: { readonly isDone: boolean } | undefined;
}

interface TextRun {
  readonly start: number;
  readonly end: number;
  readonly style: ParagraphStyle;
  readonly attachment: NoteAttachmentRef | undefined;
}

interface NoteLine {
  readonly text: string;
  readonly style: ParagraphStyle;
}

const PLAIN_STYLE: ParagraphStyle = { listStyle: -1, indent: 0, checklistItem: undefined };

/** Unpacks the compressed blobs Apple Notes stores. */
export function gunzipIfNeeded(data: Uint8Array): Uint8Array {
  return data[0] === 0x1f && data[1] === 0x8b ? NodeZlib.gunzipSync(data) : data;
}

function readParagraphStyle(bytes: Uint8Array): ParagraphStyle {
  const fields = readProtobufFields(bytes);
  const checklist = fields.find((entry) => entry.field === 5);
  return {
    listStyle: fields.find((entry) => entry.field === 1)?.value ?? -1,
    indent: fields.find((entry) => entry.field === 4)?.value ?? 0,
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

function readAttachmentRef(bytes: Uint8Array): NoteAttachmentRef {
  return {
    id: decodeProtobufText(readNestedMessage(bytes, 1)),
    typeUti: decodeProtobufText(readNestedMessage(bytes, 2)),
  };
}

function readTextRun(bytes: Uint8Array, start: number): TextRun {
  let end = start;
  let style = PLAIN_STYLE;
  let attachment: NoteAttachmentRef | undefined;
  for (const entry of readProtobufFields(bytes)) {
    if (entry.field === 1) end = start + entry.value;
    if (entry.field === 2) style = readParagraphStyle(entry.bytes);
    if (entry.field === 12) attachment = readAttachmentRef(entry.bytes);
  }
  return { start, end, style, attachment };
}

function readTextRuns(messages: ReadonlyArray<Uint8Array>): Array<TextRun> {
  const runs: Array<TextRun> = [];
  for (const message of messages) runs.push(readTextRun(message, runs.at(-1)?.end ?? 0));
  return runs;
}

function splitIntoLines(
  text: string,
  runs: ReadonlyArray<TextRun>,
  describeAttachment: (ref: NoteAttachmentRef) => string,
): Array<NoteLine> {
  const attachmentByPosition = new Map(runs.map((run) => [run.start, run.attachment]));
  let lineStart = 0;
  let runIndex = 0;
  return text.split("\n").map((line) => {
    const start = lineStart;
    lineStart += line.length + 1;
    while ((runs[runIndex]?.end ?? Infinity) <= start) runIndex += 1;
    return {
      style: runs[runIndex]?.style ?? PLAIN_STYLE,
      text: line.replaceAll(ATTACHMENT_CHARACTER, (_match, offset: number) => {
        const attachment = attachmentByPosition.get(start + offset);
        return attachment === undefined ? "[attachment]" : describeAttachment(attachment);
      }),
    };
  });
}

function formatLines(lines: ReadonlyArray<NoteLine>): string {
  const itemNumbers: Array<number> = [];
  return lines
    .map(({ text, style }) => {
      const isNumbered = style.listStyle === LIST_STYLES.number;
      const itemNumber = isNumbered ? (itemNumbers[style.indent] ?? 0) + 1 : 0;
      itemNumbers.length = style.indent;
      itemNumbers[style.indent] = itemNumber;
      const indentation = "  ".repeat(style.indent);
      if (style.checklistItem !== undefined) {
        return `${indentation}${style.checklistItem.isDone ? "☑" : "☐"} ${text}`;
      }
      if (style.listStyle === LIST_STYLES.bullet) return `${indentation}• ${text}`;
      if (style.listStyle === LIST_STYLES.dash) return `${indentation}– ${text}`;
      return isNumbered ? `${indentation}${String(itemNumber)}. ${text}` : text;
    })
    .join("\n");
}

/**
 * Decodes a note body, putting the text of tables, tags and file names where they appear. Throws
 * when the data holds no text at all, which even an empty note has.
 */
export function decodeNoteContent(
  data: Uint8Array,
  describeAttachment: (ref: NoteAttachmentRef) => string = () => "[attachment]",
): DecodedNoteContent {
  const fields = readProtobufFields(readNestedMessage(gunzipIfNeeded(data), 2, 3));
  const textField = fields.find((entry) => entry.field === 2);
  if (textField === undefined) throw new Error("The note data holds no text.");
  const text = decodeProtobufText(textField.bytes);
  const runs = readTextRuns(
    fields.filter((entry) => entry.field === 5).map((entry) => entry.bytes),
  );
  const lines = splitIntoLines(text, runs, describeAttachment);
  const checklist = lines.flatMap(({ style }) => style.checklistItem ?? []);
  return {
    text: formatLines(lines),
    checklistDone: checklist.filter((item) => item.isDone).length,
    checklistTotal: checklist.length,
  };
}
