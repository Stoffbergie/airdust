const PART_SIZE = 250;

/** Reads something for many values in parts, letting the daemon answer requests in between. */
export function* readInParts<Value, Found>(
  values: ReadonlyArray<Value>,
  read: (part: ReadonlyArray<Value>) => ReadonlyArray<Found>,
): Generator<void, Array<Found>> {
  const found: Array<Found> = [];
  for (let start = 0; start < values.length; start += PART_SIZE) {
    for (const row of read(values.slice(start, start + PART_SIZE))) found.push(row);
    yield;
  }
  return found;
}
