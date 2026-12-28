// @effect-diagnostics nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";

import type {
  SnapshotRowRun,
  WorkspaceSnapshot,
  WorkspaceSnapshotUpdate,
} from "@airdust/contracts";

import type { TableChanges, TableReads } from "./TableChanges.ts";

type PartName = keyof WorkspaceSnapshot;

interface PartRead<Part> {
  /** Everything the part depends on that is not in the store, such as the day it is. */
  readonly inputs: ReadonlyArray<string>;
  /** A table of which `inputs` has everything the part uses, so its other changes do not count. */
  readonly tableInInputs?: string | undefined;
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

interface KeptPart extends PartVersion {
  readonly value: unknown;
  readonly versionBefore: PartVersion | undefined;
  readonly inputs: string;
  readonly reads: TableReads;
  readonly readAtMs: number;
  readonly changesAtMs: number;
}

function encodeRows(value: unknown): EncodedRows {
  const rows: ReadonlyArray<unknown> = Array.isArray(value) ? value : [value];
  return rows.map((row) => JSON.stringify(row));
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
  private readonly launchId = NodeCrypto.randomUUID();
  private versionCount = 0;

  constructor(changes: TableChanges) {
    this.changes = changes;
  }

  private isStillTrue(part: KeptPart, inputs: string, nowMs: number): boolean {
    const isInTime = nowMs >= part.readAtMs && nowMs < part.changesAtMs;
    return isInTime && part.inputs === inputs && this.changes.isUnchanged(part.reads);
  }

  /** Reads a part of the snapshot, or returns the one from before while it is still true. */
  read<Name extends PartName>(
    name: Name,
    nowMs: number,
    { inputs, tableInInputs, read, changesAtMs }: PartRead<WorkspaceSnapshot[Name]>,
  ): WorkspaceSnapshot[Name] {
    const before = this.kept.get(name);
    const inputKey = JSON.stringify(inputs);
    if (before !== undefined && this.isStillTrue(before, inputKey, nowMs)) {
      return before.value as WorkspaceSnapshot[Name];
    }
    const { value, reads } = this.changes.record(read);
    const rows = encodeRows(value);
    const isSame = before !== undefined && areSameRows(before.rows, rows);
    if (!isSame) this.versionCount += 1;
    const replaced = before && { tag: before.tag, rows: before.rows };
    const next: KeptPart = {
      value: isSame ? before.value : value,
      rows,
      versionBefore: isSame ? before.versionBefore : replaced,
      tag: isSame ? before.tag : `${this.launchId}:${String(this.versionCount)}`,
      inputs: inputKey,
      reads: new Map([...reads].filter(([table]) => table !== tableInInputs)),
      readAtMs: nowMs,
      changesAtMs: changesAtMs?.(value) ?? Number.POSITIVE_INFINITY,
    };
    this.kept.set(name, next);
    return next.value as WorkspaceSnapshot[Name];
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
