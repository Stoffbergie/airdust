/** A colour as the browser computed it. */
export interface Colour {
  readonly red: number;
  readonly green: number;
  readonly blue: number;
  readonly alpha: number;
}

const DARK_AT_MOST = 90;
const GREY_SPREAD = 30;
const LIGHT_AT_LEAST = 245;
const WHITE_SPREAD = 8;

export const WHITE: Colour = { red: 255, green: 255, blue: 255, alpha: 1 };

let pixel: CanvasRenderingContext2D | null = null;

/** Has the browser work out a colour written in any other way, by painting one pixel with it. */
function readPaintedColour(computed: string): Colour | undefined {
  if (typeof CSS === "undefined" || !CSS.supports("color", computed)) return undefined;
  if (pixel === null) {
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    pixel = canvas.getContext("2d", { willReadFrequently: true });
  }
  if (pixel === null) return undefined;
  pixel.clearRect(0, 0, 1, 1);
  pixel.fillStyle = "#010203";
  pixel.fillStyle = computed;
  if (pixel.fillStyle === "#010203") {
    pixel.fillStyle = "#040506";
    pixel.fillStyle = computed;
    if (pixel.fillStyle === "#040506") return undefined;
  }
  pixel.fillRect(0, 0, 1, 1);
  const [red = 0, green = 0, blue = 0, opacity = 0] = pixel.getImageData(0, 0, 1, 1).data;
  return { red, green, blue, alpha: opacity / 255 };
}

/** Reads a computed colour, which is `rgb()` or `rgba()` for most colours mail is written in. */
export function readColour(computed: string): Colour | undefined {
  if (!computed.startsWith("rgb")) return readPaintedColour(computed);
  const [red, green, blue, alpha = 1] = (computed.match(/[\d.]+/g) ?? []).map(Number);
  if (red === undefined || green === undefined || blue === undefined) return undefined;
  return { red, green, blue, alpha };
}

/** The colour that is seen when one colour lies over a solid one. */
export function layOver(top: Colour, ground: Colour): Colour {
  const mix = (over: number, under: number) => over * top.alpha + under * (1 - top.alpha);
  return {
    red: mix(top.red, ground.red),
    green: mix(top.green, ground.green),
    blue: mix(top.blue, ground.blue),
    alpha: 1,
  };
}

/** Whether a colour is the black or dark grey that plain text is written in. */
export function isPlainInk({ red, green, blue }: Colour): boolean {
  const lightest = Math.max(red, green, blue);
  return lightest <= DARK_AT_MOST && lightest - Math.min(red, green, blue) <= GREY_SPREAD;
}

/** Whether a background is neutral white, leaving tinted highlights alone. */
export function isWhite({ red, green, blue }: Colour): boolean {
  const darkest = Math.min(red, green, blue);
  return darkest >= LIGHT_AT_LEAST && Math.max(red, green, blue) - darkest <= WHITE_SPREAD;
}

function luminance({ red, green, blue }: Colour): number {
  const [r = 0, g = 0, b = 0] = [red, green, blue].map((channel) => {
    const share = channel / 255;
    return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function measureContrast(text: Colour, ground: Colour): number {
  const lights = [luminance(layOver(text, ground)), luminance(ground)];
  const [darker = 0, lighter = 0] = lights.sort((a, b) => a - b);
  return (lighter + 0.05) / (darker + 0.05);
}

/** The surface behind text, including any outer fade layer and text-only opacity. */
export interface ContrastSurface {
  readonly ground: Colour;
  readonly opacity: number;
  readonly backdrop: Colour | undefined;
  readonly textOpacity?: number;
}

/** Measures contrast after applying `textOpacity` to the ink and `opacity` to the whole layer. */
export function measureVisibleContrast(colour: Colour, surface: ContrastSurface): number {
  const { ground, opacity, backdrop, textOpacity = 1 } = surface;
  const faded = { ...colour, alpha: colour.alpha * textOpacity };
  const visibleGround =
    opacity < 1 && backdrop !== undefined
      ? layOver({ ...ground, alpha: opacity }, backdrop)
      : ground;
  const visibleText =
    opacity < 1 && backdrop !== undefined
      ? layOver({ ...layOver(faded, ground), alpha: opacity }, backdrop)
      : { ...faded, alpha: faded.alpha * opacity };
  return measureContrast(visibleText, visibleGround);
}
