import type { PersonPicture } from "../people/store/personPictures.ts";
import { sniffRasterImage } from "./rasterImage.ts";

/** Small avatars, bot icons, and Slack custom emoji. */
const MAX_PICTURE_BYTES = 524_288;

/** Reads a small picture, or nothing when the answer is too large or not a picture at all. */
export async function readPictureResponse(response: Response): Promise<PersonPicture | undefined> {
  const chunks: Array<Uint8Array> = [];
  let size = 0;
  for await (const chunk of response.body ?? []) {
    size += chunk.byteLength;
    if (size > MAX_PICTURE_BYTES) return undefined;
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks);
  const contentType = sniffRasterImage(bytes);
  return contentType === null ? undefined : { contentType, bytes };
}
