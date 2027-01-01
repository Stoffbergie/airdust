export interface Size {
  readonly width: number;
  readonly height: number;
}

const GAP = 12;
const SHAPE = 16 / 9;

/** How wide `count` tiles can be, as large as they fit next to and below each other. */
export function fitTiles(count: number, { width, height }: Size): number {
  let widest = 0;
  for (let columns = 1; columns <= count; columns += 1) {
    const rows = Math.ceil(count / columns);
    const byWidth = (width - GAP * (columns - 1)) / columns;
    const byHeight = ((height - GAP * (rows - 1)) / rows) * SHAPE;
    widest = Math.max(widest, Math.min(byWidth, byHeight));
  }
  return Math.floor(widest);
}
