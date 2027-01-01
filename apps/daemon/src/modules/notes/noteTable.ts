import type { NoteSpan } from "@airdust/contracts";

import {
  decodeProtobufText,
  type ProtobufField,
  readNestedMessage,
  readProtobufFields,
} from "../../formats/protobufReader.ts";
import { gunzipIfNeeded } from "./noteContent.ts";
import { joinSpans, readStyledLines } from "./noteRuns.ts";

const TABLE_TYPE = "com.apple.notes.ICTable";
const OBJECT_KINDS = { dictionary: 6, text: 10, record: 13, orderedSet: 16 };
const OBJECT_KIND_FIELDS = new Set(Object.values(OBJECT_KINDS));

/** Lookup tables of the object graph in which Apple Notes stores a table. */
interface TableGraph {
  readonly objects: ReadonlyArray<ProtobufField | undefined>;
  readonly keyNames: ReadonlyArray<string>;
  readonly typeNames: ReadonlyArray<string>;
  readonly uuids: ReadonlyArray<string>;
}

/** One pair in a table dictionary, as positions in the list of objects. */
interface TableReference {
  readonly key: number;
  readonly value: number;
}

function toHex(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("hex");
}

function readTableGraph(data: Uint8Array): TableGraph {
  const fields = readProtobufFields(readNestedMessage(gunzipIfNeeded(data), 2, 3));
  const bytesOf = (field: number) =>
    fields.filter((entry) => entry.field === field).map((entry) => entry.bytes);
  return {
    objects: bytesOf(3).map((entry) =>
      readProtobufFields(entry).find((part) => OBJECT_KIND_FIELDS.has(part.field)),
    ),
    keyNames: bytesOf(4).map(decodeProtobufText),
    typeNames: bytesOf(5).map(decodeProtobufText),
    uuids: bytesOf(6).map(toHex),
  };
}

function readReference(objectId: Uint8Array): number {
  return readProtobufFields(objectId).find((entry) => entry.field === 6)?.value ?? -1;
}

/** Record fields are pairs of a key number and the value it holds. */
function readRecord(
  record: Uint8Array,
): Array<{ readonly key: number; readonly value: Uint8Array }> {
  return readProtobufFields(record)
    .filter((entry) => entry.field === 3)
    .map((entry) => ({
      key: readProtobufFields(entry.bytes).find((part) => part.field === 1)?.value ?? 0,
      value: readNestedMessage(entry.bytes, 2),
    }));
}

function readUuid(graph: TableGraph, objectIndex: number): string | undefined {
  const record = graph.objects[objectIndex];
  if (record?.field !== OBJECT_KINDS.record) return undefined;
  const value = readRecord(record.bytes)[0]?.value;
  if (value === undefined) return undefined;
  return graph.uuids[readProtobufFields(value).find((entry) => entry.field === 2)?.value ?? -1];
}

function readDictionary(dictionary: Uint8Array): Array<TableReference> {
  return readProtobufFields(dictionary)
    .filter((entry) => entry.field === 1)
    .map((entry) => ({
      key: readReference(readNestedMessage(entry.bytes, 1)),
      value: readReference(readNestedMessage(entry.bytes, 2)),
    }));
}

/** Maps each row or column, by every id it is known by, to its position in the table. */
function readPositions(graph: TableGraph, objectIndex: number): Map<string, number> {
  const positions = new Map<string, number>();
  const set = graph.objects[objectIndex];
  if (set?.field !== OBJECT_KINDS.orderedSet) return positions;
  const ordering = readNestedMessage(set.bytes, 1);
  readProtobufFields(readNestedMessage(ordering, 1))
    .filter((entry) => entry.field === 2)
    .forEach((entry, position) => {
      positions.set(toHex(readNestedMessage(entry.bytes, 2)), position);
    });
  for (const alias of readDictionary(readNestedMessage(ordering, 2))) {
    const position = positions.get(readUuid(graph, alias.key) ?? "");
    const aliasUuid = readUuid(graph, alias.value);
    if (position !== undefined && aliasUuid !== undefined) positions.set(aliasUuid, position);
  }
  return positions;
}

function readCell(graph: TableGraph, objectIndex: number): Array<NoteSpan> {
  const cell = graph.objects[objectIndex];
  if (cell?.field !== OBJECT_KINDS.text) return [];
  const spans = (readStyledLines(cell.bytes) ?? []).flatMap((line, index) => [
    ...(index === 0 ? [] : [{ text: "\n" }]),
    ...line.pieces.map((piece) => ("span" in piece ? piece.span : { text: "[attachment]" })),
  ]);
  return joinSpans(spans);
}

function readDictionaryObject(graph: TableGraph, objectIndex: number): Array<TableReference> {
  const object = graph.objects[objectIndex];
  return object?.field === OBJECT_KINDS.dictionary ? readDictionary(object.bytes) : [];
}

function fillCells(
  graph: TableGraph,
  table: ReadonlyMap<string, number>,
): Array<Array<Array<NoteSpan>>> {
  const rowPositions = readPositions(graph, table.get("crRows") ?? -1);
  const columnPositions = readPositions(graph, table.get("crColumns") ?? -1);
  const rowCount = Math.max(-1, ...rowPositions.values()) + 1;
  const columnCount = Math.max(-1, ...columnPositions.values()) + 1;
  const cells = Array.from({ length: rowCount }, () =>
    Array.from({ length: columnCount }, (): Array<NoteSpan> => []),
  );
  for (const column of readDictionaryObject(graph, table.get("cellColumns") ?? -1)) {
    const columnPosition = columnPositions.get(readUuid(graph, column.key) ?? "");
    if (columnPosition === undefined) continue;
    for (const row of readDictionaryObject(graph, column.value)) {
      const cellRow = cells[rowPositions.get(readUuid(graph, row.key) ?? "") ?? -1];
      if (cellRow !== undefined) cellRow[columnPosition] = readCell(graph, row.value);
    }
  }
  return cells;
}

function isTableRecord(graph: TableGraph, object: ProtobufField | undefined): boolean {
  if (object?.field !== OBJECT_KINDS.record) return false;
  const type = readProtobufFields(object.bytes).find((entry) => entry.field === 1);
  return graph.typeNames[type?.value ?? -1] === TABLE_TYPE;
}

/** Reads the cells of a table inside a note, row by row. */
export function decodeNoteTable(data: Uint8Array): Array<Array<Array<NoteSpan>>> {
  const graph = readTableGraph(data);
  const table = graph.objects.find((object) => isTableRecord(graph, object));
  if (table === undefined) return [];
  const parts = readRecord(table.bytes).map(
    ({ key, value }) => [graph.keyNames[key] ?? "", readReference(value)] as const,
  );
  return fillCells(graph, new Map(parts));
}
