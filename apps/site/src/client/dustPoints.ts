const GOLDEN_ANGLE = 2.399963;
const ORBIT_STEPS = 180;

export const ORBIT_WIDTH = 1.72;
export const ORBIT_HEIGHT = 1.32;

export interface DustPoint {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** How far out the speck starts before the dust gathers. */
  readonly stray: number;
  /** Between 0 and 1: when the speck joins the ball. */
  readonly delay: number;
}

function scatter(index: number): number {
  const value = Math.sin(index * 12.9898 + 78.233) * 43_758.5453;
  return value - Math.floor(value);
}

/** Spreads specks evenly over a ball. */
export function spreadDust(count: number): ReadonlyArray<DustPoint> {
  return Array.from({ length: count }, (_, index) => {
    const y = 1 - (2 * (index + 0.5)) / count;
    const ring = Math.sqrt(1 - y * y);
    const angle = index * GOLDEN_ANGLE;
    return {
      x: Math.cos(angle) * ring,
      y,
      z: Math.sin(angle) * ring,
      stray: 1.5 + ((index * 7919) % 100) / 45,
      delay: scatter(index),
    };
  });
}

function measureOrbit(): ReadonlyArray<number> {
  const lengths = [0];
  let total = 0;
  for (let step = 1; step <= ORBIT_STEPS; step += 1) {
    const at = ((step - 0.5) / ORBIT_STEPS) * Math.PI * 2;
    total += Math.hypot(Math.sin(at) * ORBIT_WIDTH, Math.cos(at) * ORBIT_HEIGHT);
    lengths.push(total);
  }
  return lengths;
}

const ORBIT_LENGTHS = measureOrbit();

/** Turns a share of the orbit's length into an angle, so icons keep the same distance everywhere. */
export function orbitAngle(share: number): number {
  const wanted = (share - Math.floor(share)) * (ORBIT_LENGTHS.at(-1) ?? 0);
  const next = Math.max(
    1,
    ORBIT_LENGTHS.findIndex((length) => length >= wanted),
  );
  const before = ORBIT_LENGTHS[next - 1] ?? 0;
  const after = ORBIT_LENGTHS[next] ?? before;
  const between = after === before ? 0 : (wanted - before) / (after - before);
  return ((next - 1 + between) / ORBIT_STEPS) * Math.PI * 2;
}
