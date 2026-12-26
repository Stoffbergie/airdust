export const EMOJI_COLUMNS = 8;

const SIDEWAYS: Readonly<Record<string, number>> = { ArrowLeft: -1, ArrowRight: 1 };

function clamp(value: number, max: number): number {
  return Math.max(0, Math.min(value, max));
}

function moveDown(sizes: ReadonlyArray<number>, group: number, offset: number): number {
  const size = sizes[group] ?? 0;
  const isLastRow = Math.floor(offset / EMOJI_COLUMNS) === Math.floor((size - 1) / EMOJI_COLUMNS);
  if (!isLastRow) return Math.min(offset + EMOJI_COLUMNS, size - 1);
  const next = sizes[group + 1];
  if (next === undefined) return offset;
  return size + Math.min(offset % EMOJI_COLUMNS, next - 1);
}

function moveUp(sizes: ReadonlyArray<number>, group: number, offset: number): number {
  const above = sizes[group - 1];
  if (offset >= EMOJI_COLUMNS) return offset - EMOJI_COLUMNS;
  if (above === undefined) return offset;
  const lastRow = Math.floor((above - 1) / EMOJI_COLUMNS) * EMOJI_COLUMNS;
  return Math.min(lastRow + offset, above - 1) - above;
}

/**
 * Finds the emoji an arrow key leads to, or nothing for other keys. The groups stand below each
 * other, each filled row by row, and none of them is empty.
 */
export function moveInEmojiGrid(
  sizes: ReadonlyArray<number>,
  index: number,
  key: string,
): number | undefined {
  const total = sizes.reduce((sum, size) => sum + size, 0);
  const step = SIDEWAYS[key];
  if (step !== undefined) return clamp(index + step, total - 1);
  if (key !== "ArrowDown" && key !== "ArrowUp") return undefined;
  let start = 0;
  let group = 0;
  while (group < sizes.length - 1 && index >= start + (sizes[group] ?? 0)) {
    start += sizes[group] ?? 0;
    group += 1;
  }
  const move = key === "ArrowDown" ? moveDown : moveUp;
  return start + move(sizes, group, index - start);
}
