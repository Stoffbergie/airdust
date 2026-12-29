import { takeDesktopWindowPicture } from "../desktopHost.ts";
import { drawPicture, paintOver, savePicture } from "./pictureCanvas.ts";
import { findPrivateAreas } from "./privateAreas.ts";

const MAX_TRIES = 2;

async function takeHiddenPicture(): Promise<string | undefined> {
  const areas = findPrivateAreas();
  const taken = await takeDesktopWindowPicture();
  if (taken === null) return undefined;
  if (JSON.stringify(findPrivateAreas()) !== JSON.stringify(areas)) return undefined;
  const canvas = drawPicture(await createImageBitmap(new Blob([taken])));
  const scaleX = canvas.width / window.innerWidth;
  const scaleY = canvas.height / window.innerHeight;
  const covered = areas.map(({ x, y, width, height }) => ({
    x: Math.floor(x * scaleX),
    y: Math.floor(y * scaleY),
    width: Math.ceil(width * scaleX) + 1,
    height: Math.ceil(height * scaleY) + 1,
  }));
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
