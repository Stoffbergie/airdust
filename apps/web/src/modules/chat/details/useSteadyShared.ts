import { useState } from "react";

import type { ChannelDetailsView } from "../../../workspace/workspaceTypes.ts";

type SharedFile = ChannelDetailsView["sharedFiles"][number];

const MOST_FILES_SHOWN = 8;

export function isPicture({ mimeType }: SharedFile): boolean {
  return mimeType.toLowerCase().startsWith("image/");
}

/**
 * The latest photos and files. A picture whose small one was only looked up now counts as a photo
 * from then on, but joins the photos when the details are next opened, so that nothing moves.
 */
export function useSteadyShared({ sharedPhotos, sharedFiles }: ChannelDetailsView): {
  readonly photos: ReadonlyArray<SharedFile>;
  readonly files: ReadonlyArray<SharedFile>;
} {
  const [first] = useState({ sharedPhotos, sharedFiles });
  const firstPhotoIds = new Set(first.sharedPhotos.map(({ id }) => id));
  const firstPictures = first.sharedFiles.filter(isPicture);
  const firstPictureIds = new Set(firstPictures.map(({ id }) => id));
  const newestFirst = [...first.sharedPhotos, ...first.sharedFiles].reduce(
    (newest, { sentAtMs }) => Math.max(newest, sentAtMs),
    0,
  );
  return {
    photos: sharedPhotos.filter(
      ({ id, sentAtMs }) => firstPhotoIds.has(id) || sentAtMs > newestFirst,
    ),
    files: [...sharedFiles.filter(({ id }) => !firstPictureIds.has(id)), ...firstPictures]
      .toSorted((a, b) => b.sentAtMs - a.sentAtMs)
      .slice(0, MOST_FILES_SHOWN),
  };
}
