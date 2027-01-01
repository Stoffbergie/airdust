import { useMemo } from "react";

import type { SharedFileView } from "@airdust/contracts";

import { useOlderFiles } from "./useOlderFiles.ts";

/** Has the place of the first `count` photos looked up where it is missing, the newest first. */
export function usePhotoPlaces(
  channelId: string,
  photos: ReadonlyArray<SharedFileView>,
  options: {
    readonly revision: number;
    readonly count: number;
    readonly onFound: () => void;
  },
): void {
  const { revision, count, onFound } = options;
  const oldestFirst = useMemo(
    () =>
      photos
        .slice(0, count)
        .toReversed()
        .map((photo) => ({ id: photo.messageId, attachments: [photo] })),
    [photos, count],
  );
  useOlderFiles(channelId, oldestFirst, revision, onFound);
}
