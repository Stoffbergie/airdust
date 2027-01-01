import { takeDesktopWindowPicture } from "../../window/desktopHost.ts";
import { drawPicture, paintOver, type PictureArea, savePicture } from "./pictureCanvas.ts";
import { findPrivateAreas } from "./privateAreas.ts";

const MAX_TRIES = 2;
/** What a JPEG smears stays inside squares of this many pixels. */
const JPEG_BLOCK = 16;

/** Grows an area to whole JPEG blocks of the picture as it was taken, then fits it to its size. */
function coverBlocks(area: PictureArea, pixels: number, scale: number): PictureArea {
  const floor = (at: number) => Math.floor((at * pixels) / JPEG_BLOCK) * JPEG_BLOCK * scale;
  const ceil = (at: number) => Math.ceil((at * pixels) / JPEG_BLOCK) * JPEG_BLOCK * scale;
  const x = Math.floor(floor(area.x));
  const y = Math.floor(floor(area.y));
  return {
    x,
    y,
    width: Math.ceil(ceil(area.x + area.width)) - x,
    height: Math.ceil(ceil(area.y + area.height)) - y,
  };
}

async function takeHiddenPicture(): Promise<string | undefined> {
  const areas = findPrivateAreas();
  const taken = await takeDesktopWindowPicture();
  if (taken === null) return undefined;
  if (JSON.stringify(findPrivateAreas()) !== JSON.stringify(areas)) return undefined;
  const picture = await createImageBitmap(new Blob([taken]));
  const canvas = drawPicture(picture);
  const pixels = picture.width / window.innerWidth;
  const scale = canvas.width / picture.width;
  const covered = areas.map((area) => coverBlocks(area, pixels, scale));
  const isDark = document.documentElement.dataset["appearance"] === "dark";
  paintOver(canvas, covered, isDark ? "#3d3d3d" : "#cfcfcf");
  return savePicture(canvas);
}

/**
 * Takes a picture of the window with everything hidden that can be read or seen in it. Something
 * that moved in the meantime might not be covered, so there is no picture then.
 */
export async function takeWindowPicture(): Promise<string | undefined> {
  for (let attempt = 0; attempt < MAX_TRIES; attempt += 1) {
    const picture = await takeHiddenPicture().catch(() => undefined);
    if (picture !== undefined) return picture;
  }
  return undefined;
}
