const GOLDEN_ANGLE = 2.399963;
const LOOSE_EVERY = 6;

export interface DustSpeck {
  /** Where the speck sits on the ball, which has a radius of 1. */
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Where the speck floats in the window before it joins, as a share of its width and height. */
  readonly looseX: number;
  readonly looseY: number;
  readonly looseSize: number;
  /** Most specks only show on the ball, so that the window never looks like snow. */
  readonly isSeenLoose: boolean;
  /** Between 0 and 1: when the speck joins the ball. */
  readonly turn: number;
}

function scatter(index: number, salt: number): number {
  const value = Math.sin(index * 12.9898 + salt * 78.233) * 43_758.5453;
  return value - Math.floor(value);
}

/** Spreads specks evenly over a ball, the same way each time. */
export function spreadDust(count: number): ReadonlyArray<DustSpeck> {
  return Array.from({ length: count }, (_, index) => {
    const y = 1 - (2 * (index + 0.5)) / count;
    const ring = Math.sqrt(1 - y * y);
    const angle = index * GOLDEN_ANGLE;
    return {
      x: Math.cos(angle) * ring,
      y,
      z: Math.sin(angle) * ring,
      looseX: scatter(index, 1),
      looseY: scatter(index, 2),
      looseSize: 0.5 + scatter(index, 3) ** 3 * 1.6,
      isSeenLoose: index % LOOSE_EVERY === 0,
      turn: scatter(index, 4),
    };
  });
}
