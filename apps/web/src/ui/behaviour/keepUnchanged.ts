function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Finds a row again after rows above it came or went. An event has a row for each of its days. */
function readRowKey(row: unknown, index: number): string {
  if (!isRecord(row) || typeof row["id"] !== "string") return String(index);
  return `${row["id"]} ${String(row["dateKey"] ?? "")}`;
}

function keepUnchangedRows(
  before: ReadonlyArray<unknown>,
  after: ReadonlyArray<unknown>,
): ReadonlyArray<unknown> {
  const rowsBefore = new Map(before.map((row, index) => [readRowKey(row, index), row]));
  const rows = after.map((row, index) =>
    keepUnchanged(rowsBefore.get(readRowKey(row, index)), row),
  );
  const isSame = rows.length === before.length && rows.every((row, index) => row === before[index]);
  return isSame ? before : rows;
}

function keepUnchangedFields(
  before: Readonly<Record<string, unknown>>,
  after: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> {
  const fields = Object.entries(after).map(
    ([name, value]) => [name, keepUnchanged(before[name], value)] as const,
  );
  const isSame =
    fields.length === Object.keys(before).length &&
    fields.every(([name, value]) => name in before && value === before[name]);
  return isSame ? before : Object.fromEntries(fields);
}

/**
 * Returns `after` with everything in it that equals what was in `before` replaced by the very same
 * object, so a component that is given it does not draw again.
 */
export function keepUnchanged<Value>(before: unknown, after: Value): Value {
  if (before === after) return after;
  let kept: unknown = after;
  if (Array.isArray(before) && Array.isArray(after)) kept = keepUnchangedRows(before, after);
  else if (isRecord(before) && isRecord(after)) kept = keepUnchangedFields(before, after);
  return kept as Value;
}
