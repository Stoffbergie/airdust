/** Sparse sorted snapshot of Apple Mail message states and label edges (~2 MB per 150k rows). */
export interface SparseMailSnapshot {
  readonly rowIds: Uint32Array;
  readonly states: Uint32Array;
  readonly labelMessageIds: Uint32Array;
  readonly labelMailboxIds: Uint32Array;
}

/** Exact streaming diff output between two sparse Apple Mail snapshots. */
export interface MailSnapshotDiff {
  readonly addedRowIds: ReadonlyArray<number>;
  readonly updatedRowIds: ReadonlyArray<number>;
  readonly deletedRowIds: ReadonlyArray<number>;
  readonly labelChanges: number;
}

function compareLabelTuple(aMsg: number, aMb: number, bMsg: number, bMb: number): number {
  return aMsg !== bMsg ? aMsg - bMsg : aMb - bMb;
}

function countLabelPairDiffs(prev: SparseMailSnapshot, curr: SparseMailSnapshot): number {
  let changes = 0;
  let a = 0;
  let b = 0;
  while (a < prev.labelMessageIds.length && b < curr.labelMessageIds.length) {
    const cmp = compareLabelTuple(
      prev.labelMessageIds[a] ?? 0,
      prev.labelMailboxIds[a] ?? 0,
      curr.labelMessageIds[b] ?? 0,
      curr.labelMailboxIds[b] ?? 0,
    );
    if (cmp === 0) {
      a += 1;
      b += 1;
    } else if (cmp < 0) {
      changes += 1;
      a += 1;
    } else {
      changes += 1;
      b += 1;
    }
  }
  return changes + (prev.labelMessageIds.length - a) + (curr.labelMessageIds.length - b);
}

/** Computes an exact sorted diff over both `messages` and `labels` (immune to checksum collisions). */
export function diffSparseMailSnapshots(
  prev: SparseMailSnapshot,
  curr: SparseMailSnapshot,
): MailSnapshotDiff {
  const addedRowIds: Array<number> = [];
  const updatedRowIds: Array<number> = [];
  const deletedRowIds: Array<number> = [];
  let i = 0;
  let j = 0;
  while (i < prev.rowIds.length && j < curr.rowIds.length) {
    const pId = prev.rowIds[i] ?? 0;
    const cId = curr.rowIds[j] ?? 0;
    if (pId === cId) {
      if (prev.states[i] !== curr.states[j]) {
        updatedRowIds.push(cId);
      }
      i += 1;
      j += 1;
    } else if (pId < cId) {
      deletedRowIds.push(pId);
      i += 1;
    } else {
      addedRowIds.push(cId);
      j += 1;
    }
  }
  for (; i < prev.rowIds.length; i += 1) {
    deletedRowIds.push(prev.rowIds[i] ?? 0);
  }
  for (; j < curr.rowIds.length; j += 1) {
    addedRowIds.push(curr.rowIds[j] ?? 0);
  }
  return {
    addedRowIds,
    updatedRowIds,
    deletedRowIds,
    labelChanges: countLabelPairDiffs(prev, curr),
  };
}
