// @effect-diagnostics nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";

import type {
  SnapshotRowRun,
  WorkspaceSnapshot,
  WorkspaceSnapshotUpdate,
} from "@airdust/contracts";

import type { TableChanges, TableReads } from "./TableChanges.ts";
import { type ListRow, refreshList, type TrackedList } from "./trackedList.ts";

type PartName = keyof WorkspaceSnapshot;

interface PartRead<Part> {
  /** Everything the part depends on that is not in the store, such as the day it is. */
  readonly inputs: ReadonlyArray<string>;
  readonly read: () => Part;
  /** When the part becomes different only because time passes. */
  readonly changesAtMs?: ((part: Part) => number) | undefined;
}

/** The JSON of each row of a list, or of the whole value of a part that is not a list. */
type EncodedRows = ReadonlyArray<string | undefined>;

interface PartVersion {
  readonly tag: string;
  readonly rows: EncodedRows;
}

/** What a part was read from, which tells until when it is true. */
interface PartValidity {
  readonly inputs: string;
  readonly reads: TableReads;
  /** The rows that the part was made from, when it can be read by row. */
  readonly list?: ReadonlyArray<ListRow>;
  /** What the rows show that is not in the store. */
  readonly outside?: string | undefined;
  readonly readAtMs: number;
  readonly changesAtMs: number;
}

interface KeptPart extends PartVersion, PartValidity {
  readonly value: unknown;
  readonly versionBefore: PartVersion | undefined;
}

const ENCODED_ROWS = new WeakMap<object, string>();

/** Rows are never changed in place, so a row that is kept does not have to be encoded again. */
function encodeRow(row: unknown): string | undefined {
  if (typeof row !== "object" || row === null) return JSON.stringify(row);
  const encoded = ENCODED_ROWS.get(row) ?? JSON.stringify(row);
  ENCODED_ROWS.set(row, encoded);
  return encoded;
}

function encodeRows(value: unknown): EncodedRows {
  const rows: ReadonlyArray<unknown> = Array.isArray(value) ? value : [value];
  return rows.map(encodeRow);
}

function areSameRows(rows: EncodedRows, others: EncodedRows): boolean {
  return rows.length === others.length && rows.every((row, index) => row === others[index]);
}

/** Describes a list as runs of rows that a window holds, with the rows that it lacks in between. */
function listRowRuns(
  list: ReadonlyArray<unknown>,
  rows: EncodedRows,
  heldRows: EncodedRows,
): ReadonlyArray<SnapshotRowRun> {
  const heldPlaces = new Map(heldRows.map((row, place) => [row, place]));
  const runs: Array<{ heldFrom: number; heldTo: number } | { rows: Array<unknown> }> = [];
  for (const [index, row] of rows.entries()) {
    const place = heldPlaces.get(row);
    const run = runs.at(-1);
    if (place === undefined) {
      if (run !== undefined && "rows" in run) run.rows.push(list[index]);
      else runs.push({ rows: [list[index]] });
    } else if (run !== undefined && "heldTo" in run && run.heldTo === place) {
      run.heldTo += 1;
    } else {
      runs.push({ heldFrom: place, heldTo: place + 1 });
    }
  }
  return runs;
}

/**
 * Keeps the parts of the last workspace snapshot, so that only what changed is read again and only
 * what a window lacks is sent.
 */
export class SnapshotParts {
  private readonly changes: TableChanges;
  private readonly kept = new Map<string, KeptPart>();
  private readonly launchId = NodeCrypto.randomBytes(6).toString("base64url");
  private versionCount = 0;

  constructor(changes: TableChanges) {
    this.changes = changes;
  }

  /** Whether a part is still true, leaving out changes to the tables of which the rows are known. */
  private isStillTrue(
    part: KeptPart,
    now: { readonly inputKey: string; readonly nowMs: number },
    knownTables: ReadonlyArray<string> = [],
  ): boolean {
    const isInTime = now.nowMs >= part.readAtMs && now.nowMs < part.changesAtMs;
    const isUnchanged = this.changes.isUnchanged(part.reads, knownTables);
    return isInTime && part.inputs === now.inputKey && isUnchanged;
  }

  /** Reads a part that is made from a list, only the changed rows of it when that is enough. */
  readList<Name extends PartName, Row extends ListRow>(
    name: Name,
    nowMs: number,
    part: {
      readonly inputs: ReadonlyArray<string>;
      readonly list: TrackedList<Row, WorkspaceSnapshot[Name]>;
      /** When the part becomes different only because time passes. */
      readonly changesAtMs?: (rows: ReadonlyArray<Row>) => number;
    },
  ): WorkspaceSnapshot[Name] {
    const { inputs, list, changesAtMs } = part;
    const before = this.kept.get(name);
    const now = { inputKey: JSON.stringify(inputs), nowMs };
    const outside = list.outside?.now;
    if (before !== undefined && before.outside === outside && this.isStillTrue(before, now)) {
      return before.value as WorkspaceSnapshot[Name];
    }
    const { rows, reads } = this.readRows(before, now, list);
    const value = list.show(rows);
    return this.keep(name, value, {
      list: rows,
      outside,
      inputs: now.inputKey,
      reads,
      readAtMs: nowMs,
      changesAtMs: changesAtMs?.(rows) ?? Number.POSITIVE_INFINITY,
    });
  }

  private readRows<Row extends ListRow>(
    before: KeptPart | undefined,
    now: { readonly inputKey: string; readonly nowMs: number },
    list: TrackedList<Row, unknown>,
  ): { readonly rows: ReadonlyArray<Row>; readonly reads: TableReads } {
    if (before !== undefined && this.isStillTrue(before, now, list.tables)) {
      const since = { changes: this.changes, reads: before.reads, outside: before.outside };
      const rows = refreshList(before.list as ReadonlyArray<Row>, list, since);
      if (rows !== undefined) return { rows, reads: this.changes.countAgain(before.reads) };
    }
    const { value, reads } = this.changes.record(() => list.readRows());
    return { rows: value, reads };
  }

  /** Reads a part of the snapshot, or returns the one from before while it is still true. */
  read<Name extends PartName>(
    name: Name,
    nowMs: number,
    part: PartRead<WorkspaceSnapshot[Name]>,
  ): WorkspaceSnapshot[Name] {
    const before = this.kept.get(name);
    const inputKey = JSON.stringify(part.inputs);
    if (before !== undefined && this.isStillTrue(before, { inputKey, nowMs })) {
      return before.value as WorkspaceSnapshot[Name];
    }
    const { value, reads } = this.changes.record(part.read);
    return this.keep(name, value, {
      inputs: inputKey,
      reads,
      readAtMs: nowMs,
      changesAtMs: part.changesAtMs?.(value) ?? Number.POSITIVE_INFINITY,
    });
  }

  /** Keeps what was read, as a new version only when it differs from the one before. */
  private keep<Part>(name: PartName, value: Part, validity: PartValidity): Part {
    const before = this.kept.get(name);
    const rows = encodeRows(value);
    const isSame = before !== undefined && areSameRows(before.rows, rows);
    if (!isSame) this.versionCount += 1;
    const replaced = before && { tag: before.tag, rows: before.rows };
    const next: KeptPart = {
      value: isSame ? before.value : value,
      rows,
      versionBefore: isSame ? before.versionBefore : replaced,
      tag: isSame ? before.tag : `${this.launchId}:${String(this.versionCount)}`,
      ...validity,
    };
    this.kept.set(name, next);
    return next.value as Part;
  }

  /**
   * Leaves out the parts that a window holds, as told by the tags it was given with them. When it
   * holds the version before of a list and can take rows, only the rows that differ are sent.
   */
  leaveOutHeld(
    snapshot: WorkspaceSnapshot,
    heldTags: Readonly<Record<string, unknown>>,
    options: { readonly canTakeRows: boolean },
  ): WorkspaceSnapshotUpdate {
    const tags: Record<string, string> = {};
    const changedRows: Record<string, ReadonlyArray<SnapshotRowRun>> = {};
    const heldNames = new Set<string>();
    for (const [name, { value, tag, rows, versionBefore }] of this.kept) {
      if (value === undefined) continue;
      tags[name] = tag;
      const heldTag = heldTags[name];
      if (heldTag === tag) heldNames.add(name);
      const holdsVersionBefore = versionBefore !== undefined && heldTag === versionBefore.tag;
      if (options.canTakeRows && holdsVersionBefore && Array.isArray(value)) {
        changedRows[name] = listRowRuns(value, rows, versionBefore.rows);
        heldNames.add(name);
      }
    }
    const changed = Object.entries(snapshot).filter(([name]) => !heldNames.has(name));
    return { tags, changed: Object.fromEntries(changed), changedRows };
  }
}
