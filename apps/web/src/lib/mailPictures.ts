import type { Colour } from "./mailColour.ts";
import { hideBrokenImage } from "./mailFrameDocument.ts";
import { isDark, writeColour } from "./mailShades.ts";

const SPACER_SIZE = 3;
const SAMPLE = 32;
const CLEAR_SHARE = 0.12;
const MARK_SHARE = 0.75;
const LOST_SHARE = 0.15;
const ACCENT_SHARE = 0.02;
const ACCENT_SPREAD = 60;

/**
 * The share of a picture that is see-through, and of the rest that is as dark or light as can be,
 * and that has a hue.
 */
interface Tone {
  readonly clear: number;
  readonly dark: number;
  readonly light: number;
  readonly coloured: number;
}

/** Only a picture that came with the mail can be read, and a photo is never see-through. */
function readTone(image: HTMLImageElement): Tone | undefined {
  if (!image.src.startsWith("data:")) return undefined;
  const canvas = document.createElement("canvas");
  canvas.width = SAMPLE;
  canvas.height = SAMPLE;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (context === null) return undefined;
  context.drawImage(image, 0, 0, SAMPLE, SAMPLE);
  const { data } = context.getImageData(0, 0, SAMPLE, SAMPLE);
  let clear = 0;
  let dark = 0;
  let light = 0;
  let coloured = 0;
  for (let at = 0; at < data.length; at += 4) {
    const [red = 0, green = 0, blue = 0, alpha = 0] = data.subarray(at, at + 4);
    const [darkest, lightest] = [Math.min(red, green, blue), Math.max(red, green, blue)];
    if (alpha < 128) {
      clear += 1;
      continue;
    }
    if (lightest - darkest > ACCENT_SPREAD) coloured += 1;
    if (lightest < 90) dark += 1;
    else if (darkest > 200) light += 1;
  }
  const drawn = Math.max(1, SAMPLE * SAMPLE - clear);
  return {
    clear: clear / (SAMPLE * SAMPLE),
    dark: dark / drawn,
    light: light / drawn,
    coloured: coloured / drawn,
  };
}

/**
 * A picture made for the other kind of ground keeps that ground behind it, where it is see-through,
 * and a mark of only black or white is turned over instead.
 */
export function showMailPicture(image: HTMLImageElement, madeFor: Colour | undefined): void {
  if (image.naturalWidth === 0) {
    hideBrokenImage(image);
    return;
  }
  const isSpacer = Math.min(image.naturalWidth, image.naturalHeight) <= SPACER_SIZE;
  if (
    madeFor === undefined ||
    isSpacer ||
    /^data:image\/jpe?g|\.jpe?g(?:$|[?#])/i.test(image.src)
  ) {
    return;
  }
  const tone = readTone(image);
  if (tone !== undefined) {
    const lost = isDark(madeFor) ? tone.light : tone.dark;
    if (tone.clear === 0 || lost < LOST_SHARE) return;
    if (tone.clear >= CLEAR_SHARE && lost >= MARK_SHARE && tone.coloured < ACCENT_SHARE) {
      image.style.setProperty("filter", "invert(1)", "important");
      return;
    }
  }
  image.style.setProperty("background-color", writeColour(madeFor), "important");
}
