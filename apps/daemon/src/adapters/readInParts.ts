export const PART_SIZE = 250;

/** Splits a long list into parts that take a few milliseconds each. */
export function* listParts<Value>(
  values: ReadonlyArray<Value>,
): Generator<ReadonlyArray<Value>, void> {
  for (let start = 0; start < values.length; start += PART_SIZE) {
    yield values.slice(start, start + PART_SIZE);
  }
}

/** Reads something for many values in parts, letting the daemon answer requests in between. */
export function* readInParts<Value, Found>(
  values: ReadonlyArray<Value>,
  read: (part: ReadonlyArray<Value>) => ReadonlyArray<Found>,
): Generator<void, Array<Found>> {
  const found: Array<Found> = [];
  for (const part of listParts(values)) {
    for (const row of read(part)) found.push(row);
    yield;
  }
  return found;
}
