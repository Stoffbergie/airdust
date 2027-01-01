import { type Colour, layOver, measureContrast, WHITE } from "./mailColour.ts";

/** Greys, whites, blacks and faint tints are what a mail is written on and in, not its brand. */
const PLAIN_SPREAD = 40;
const DARK_CONTRAST = 4.5;
const STEPS = 20;
const BLACK: Colour = { red: 0, green: 0, blue: 0, alpha: 1 };

export function writeColour({ red, green, blue }: Colour): string {
  return `rgb(${String(Math.round(red))}, ${String(Math.round(green))}, ${String(Math.round(blue))})`;
}

/** Lays `share` of one colour over another that is solid. */
export function mixColours(top: Colour, under: Colour, share: number): Colour {
  return layOver({ ...top, alpha: share }, under);
}

/** Whether white reads better on a colour than black does. */
export function isDark(colour: Colour): boolean {
  return measureContrast(colour, WHITE) > DARK_CONTRAST;
}

export function isPlain({ red, green, blue }: Colour): boolean {
  return Math.max(red, green, blue) - Math.min(red, green, blue) <= PLAIN_SPREAD;
}

/** Gives a grey the faint tint another colour has. */
export function tintLike(grey: Colour, tinted: Colour): Colour {
  const middle = (tinted.red + tinted.green + tinted.blue) / 3;
  const tint = (part: number, own: number) => Math.min(255, Math.max(0, part + (own - middle) / 2));
  return {
    red: tint(grey.red, tinted.red),
    green: tint(grey.green, tinted.green),
    blue: tint(grey.blue, tinted.blue),
    alpha: 1,
  };
}

/** The colour itself, or the nearest one towards white or black that stands `contrast` off. */
export function makeReadable(colour: Colour, ground: Colour, contrast: number): Colour {
  const end = isDark(ground) ? WHITE : BLACK;
  for (let step = 0; step < STEPS; step += 1) {
    const candidate = mixColours(end, colour, step / STEPS);
    if (measureContrast(candidate, ground) >= contrast) return candidate;
  }
  return end;
}
