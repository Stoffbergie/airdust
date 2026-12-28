// @effect-diagnostics nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";

import type { WorkspaceSnapshot, WorkspaceSnapshotUpdate } from "@airdust/contracts";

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

interface KeptPart {
  readonly value: unknown;
  readonly json: string | undefined;
  readonly tag: string;
  readonly inputs: string;
  readonly reads: TableReads;
  readonly readAtMs: number;
  readonly changesAtMs: number;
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
    const json = JSON.stringify(value);
    const isSame = before !== undefined && before.json === json;
    if (!isSame) this.versionCount += 1;
    const next: KeptPart = {
      value: isSame ? before.value : value,
      json,
      tag: isSame ? before.tag : `${this.launchId}:${String(this.versionCount)}`,
      inputs: inputKey,
      reads: new Map([...reads].filter(([table]) => table !== tableInInputs)),
      readAtMs: nowMs,
      changesAtMs: changesAtMs?.(value) ?? Number.POSITIVE_INFINITY,
    };
    this.kept.set(name, next);
    return next.value as WorkspaceSnapshot[Name];
  }

  /** Leaves out the parts that a window holds, as told by the tags it was given with them. */
  leaveOutHeld(
    snapshot: WorkspaceSnapshot,
    heldTags: Readonly<Record<string, unknown>>,
  ): WorkspaceSnapshotUpdate {
    const isHeld = (name: string) => {
      const tag = this.kept.get(name)?.tag;
      return tag !== undefined && heldTags[name] === tag;
    };
    const withValue = [...this.kept].filter(([, { value }]) => value !== undefined);
    return {
      tags: Object.fromEntries(withValue.map(([name, { tag }]) => [name, tag])),
      changed: Object.fromEntries(Object.entries(snapshot).filter(([name]) => !isHeld(name))),
    };
  }
}
