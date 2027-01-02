import { useState } from "react";

import { toFileUrl, toPreviewUrl } from "../chat/messages/messageFiles.ts";

export interface PeekPicture {
  readonly itemId: string;
  readonly partId: string;
  readonly isDownloaded: boolean;
  readonly hasPreview?: boolean | undefined;
  readonly previewVersion?: string | undefined;
}

/** Shows the small picture of a file, then the whole one, and nothing when neither can be read. */
export function usePeekPicture(picture: PeekPicture | undefined) {
  const key = picture === undefined ? "" : `${picture.itemId}:${picture.partId}`;
  const [load, setLoad] = useState<{
    readonly key: string;
    readonly state: "initial" | "whole" | "failed";
  }>({ key, state: "initial" });
  const state = load.key === key ? load.state : "initial";
  if (picture === undefined || state === "failed") return undefined;
  const useWhole = state === "whole" || picture.hasPreview !== true;
  return {
    src: useWhole
      ? toFileUrl(picture.itemId, picture.partId, "whole")
      : toPreviewUrl(picture.itemId, {
          id: picture.partId,
          previewVersion: picture.previewVersion,
        }),
    onError: () => {
      const canTryWhole = !useWhole && picture.isDownloaded;
      setLoad({ key, state: canTryWhole ? "whole" : "failed" });
    },
  };
}
