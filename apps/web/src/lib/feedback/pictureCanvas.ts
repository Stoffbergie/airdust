const MAX_WIDTH = 1920;
const MAX_HEIGHT = 1600;
const MAX_LETTERS = 1_400_000;
const QUALITIES = [0.86, 0.72, 0.55, 0.4];

/** A part of a picture, in its own pixels. */
export interface PictureArea {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export function drawPicture(source: ImageBitmap): HTMLCanvasElement {
  const scale = Math.min(1, MAX_WIDTH / source.width, MAX_HEIGHT / source.height);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(source.width * scale));
  canvas.height = Math.max(1, Math.round(source.height * scale));
  const pen = canvas.getContext("2d");
  if (pen === null) throw new Error("This picture cannot be drawn");
  pen.fillStyle = "#fff";
  pen.fillRect(0, 0, canvas.width, canvas.height);
  pen.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/** Paints over areas for good: the pixels under them are not in the picture any more. */
export function paintOver(
  canvas: HTMLCanvasElement,
  areas: ReadonlyArray<PictureArea>,
  colour: string,
): void {
  const pen = canvas.getContext("2d");
  if (pen === null) throw new Error("This picture cannot be painted over");
  pen.fillStyle = colour;
  for (const { x, y, width, height } of areas) pen.fillRect(x, y, width, height);
}

/** Saves a picture small enough to send, without anything a camera or app wrote into the file. */
export function savePicture(canvas: HTMLCanvasElement): string {
  for (const quality of QUALITIES) {
    const dataUrl = canvas.toDataURL("image/jpeg", quality);
    if (dataUrl.length <= MAX_LETTERS) return dataUrl;
  }
  throw new Error("That picture is too large to send");
}

export async function readPicture(file: Blob): Promise<string> {
  const source = await createImageBitmap(file);
  return savePicture(drawPicture(source));
}

export async function hideAreas(
  dataUrl: string,
  areas: ReadonlyArray<PictureArea>,
): Promise<string> {
  const picture = new Image();
  picture.src = dataUrl;
  await picture.decode();
  const canvas = drawPicture(await createImageBitmap(picture));
  paintOver(canvas, areas, "#000");
  return savePicture(canvas);
}
