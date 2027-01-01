/** A colour as the browser computed it. */
export interface Colour {
  readonly red: number;
  readonly green: number;
  readonly blue: number;
  readonly alpha: number;
}

export const WHITE: Colour = { red: 255, green: 255, blue: 255, alpha: 1 };

let pixel: CanvasRenderingContext2D | null = null;

/** Has the browser work out a colour written in any other way, by painting one pixel with it. */
function readPaintedColour(computed: string): Colour | undefined {
  if (!CSS.supports("color", computed)) return undefined;
  if (pixel === null) {
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    pixel = canvas.getContext("2d", { willReadFrequently: true });
  }
  if (pixel === null) return undefined;
  pixel.clearRect(0, 0, 1, 1);
  pixel.fillStyle = computed;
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

function luminance({ red, green, blue }: Colour): number {
  const [r = 0, g = 0, b = 0] = [red, green, blue].map((channel) => {
    const share = channel / 255;
    return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function measureContrast(text: Colour, ground: Colour): number {
  const lights = [luminance(layOver(text, ground)), luminance(ground)];
  const [darker = 0, lighter = 0] = lights.sort((a, b) => a - b);
  return (lighter + 0.05) / (darker + 0.05);
}
