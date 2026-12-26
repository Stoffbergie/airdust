import * as NodeZlib from "node:zlib";

/** A line of a sample note: words, some of them bold, or a table that has its own record. */
export interface NoteFixtureLine {
  readonly text: string;
  /** Words on the line that stand out. */
  readonly bold?: string;
  /** The number Apple Notes uses for headings, lists and code. */
  readonly style?: number;
  readonly isQuote?: boolean;
  readonly isDone?: boolean;
  readonly tableId?: string;
}

const ATTACHMENT_CHARACTER = "\ufffc";
const TABLE_KEYS = ["crRows", "crColumns", "cellColumns"];
const TABLE_TYPES = ["com.apple.CRDT.NSUUID", "com.apple.notes.ICTable"];

function encodeVarint(value: number): Buffer {
  const bytes: Array<number> = [];
  let rest = value >>> 0;
  while (rest >= 0x80) {
    bytes.push((rest & 0x7f) | 0x80);
    rest >>>= 7;
  }
  return Buffer.from([...bytes, rest]);
}

function encodeBytes(field: number, ...parts: ReadonlyArray<Buffer>): Buffer {
  const payload = Buffer.concat(parts);
  return Buffer.concat([encodeVarint(field * 8 + 2), encodeVarint(payload.length), payload]);
}

function encodeText(field: number, text: string): Buffer {
  return encodeBytes(field, Buffer.from(text, "utf8"));
}

function encodeNumber(field: number, value: number): Buffer {
  return Buffer.concat([encodeVarint(field * 8), encodeVarint(value)]);
}

function encodeDocument(...parts: ReadonlyArray<Buffer>): Buffer {
  return NodeZlib.gzipSync(encodeBytes(2, encodeBytes(3, ...parts)));
}

function encodeStyle(line: NoteFixtureLine): Buffer {
  return encodeBytes(
    2,
    ...(line.style === undefined ? [] : [encodeNumber(1, line.style)]),
    ...(line.isDone === undefined ? [] : [encodeBytes(5, encodeNumber(2, line.isDone ? 1 : 0))]),
    ...(line.isQuote === true ? [encodeNumber(8, 1)] : []),
  );
}

function encodeLineRuns(line: NoteFixtureLine, isLast: boolean): Array<Buffer> {
  const { text, bold = "", tableId } = line;
  const style = encodeStyle(line);
  const lineBreak = isLast ? "" : "\n";
  if (tableId !== undefined) {
    const table = encodeBytes(12, encodeText(1, tableId), encodeText(2, "com.apple.notes.table"));
    return [
      encodeBytes(5, encodeNumber(1, 1), style, table),
      ...(isLast ? [] : [encodeBytes(5, encodeNumber(1, 1), style)]),
    ];
  }
  const [before = "", ...after] = bold === "" ? [text] : text.split(bold);
  return [
    { words: before, isBold: false },
    { words: bold, isBold: true },
    { words: after.join(bold) + lineBreak, isBold: false },
  ]
    .filter(({ words }) => words.length > 0)
    .map(({ words, isBold }) =>
      encodeBytes(5, encodeNumber(1, words.length), style, ...(isBold ? [encodeNumber(5, 1)] : [])),
    );
}

/** Encodes the body of a note the way Apple Notes stores it. */
export function encodeNoteBody(lines: ReadonlyArray<NoteFixtureLine>): Buffer {
  const text = lines
    .map((line) => (line.tableId === undefined ? line.text : ATTACHMENT_CHARACTER))
    .join("\n");
  const runs = lines.flatMap((line, index) => encodeLineRuns(line, index === lines.length - 1));
  return encodeDocument(encodeText(2, text), ...runs);
}

function pointTo(field: number, object: number): Buffer {
  return encodeBytes(field, encodeNumber(6, object));
}

function encodeUuidObject(uuidIndex: number): Buffer {
  const value = encodeBytes(2, encodeNumber(2, uuidIndex));
  return encodeBytes(13, encodeNumber(1, 0), encodeBytes(3, value));
}

function encodeDictionary(keys: ReadonlyArray<number>, values: ReadonlyArray<number>): Buffer {
  const pairs = keys.map((key, index) =>
    encodeBytes(1, pointTo(1, key), pointTo(2, values[index] ?? 0)),
  );
  return encodeBytes(6, ...pairs);
}

function encodeOrder(uuids: ReadonlyArray<Buffer>): Buffer {
  const places = uuids.map((uuid) => encodeBytes(2, encodeBytes(2, uuid)));
  return encodeBytes(16, encodeBytes(1, encodeBytes(1, ...places)));
}

/** Encodes a table the way Apple Notes stores it: a list of objects that point at each other. */
export function encodeNoteTable(rows: ReadonlyArray<ReadonlyArray<string>>): Buffer {
  const objects: Array<Buffer> = [];
  const addObject = (object: Buffer): number => objects.push(encodeBytes(3, object)) - 1;
  const columnNames = rows[0] ?? [];
  const uuids = [
    ...rows.map((_row, index) => `row-${String(index)}`),
    ...columnNames.map((_name, index) => `column-${String(index)}`),
  ].map((name) => Buffer.from(name.padEnd(16, "-")));
  const keys = uuids.map((_uuid, index) => addObject(encodeUuidObject(index)));
  const rowKeys = keys.slice(0, rows.length);
  const columns = columnNames.map((_name, column) => {
    const cells = rows.map((row) => addObject(encodeBytes(10, encodeText(2, row[column] ?? ""))));
    return addObject(encodeDictionary(rowKeys, cells));
  });
  const parts = [
    addObject(encodeOrder(uuids.slice(0, rows.length))),
    addObject(encodeOrder(uuids.slice(rows.length))),
    addObject(encodeDictionary(keys.slice(rows.length), columns)),
  ];
  const fields = parts.map((part, key) => encodeBytes(3, encodeNumber(1, key), pointTo(2, part)));
  addObject(encodeBytes(13, encodeNumber(1, 1), ...fields));
  return encodeDocument(
    ...objects,
    ...TABLE_KEYS.map((key) => encodeText(4, key)),
    ...TABLE_TYPES.map((type) => encodeText(5, type)),
    ...uuids.map((uuid) => encodeBytes(6, uuid)),
  );
}
