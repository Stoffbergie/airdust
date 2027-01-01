import { useEffect } from "react";

import type { WantedPicture } from "@airdust/contracts";

import { watchCall } from "../liveCall.ts";

/** While the window is made larger or smaller, only the size it ends with is asked for. */
const SETTLE_MS = 150;

/**
 * Asks for the pictures on screen, for as long as they are and the window can be seen. The width of
 * each is in the pixels of the page, and is asked for in those of the screen.
 */
export function useWatchedPictures(wanted: ReadonlyArray<WantedPicture>): void {
  const wantedKey = JSON.stringify(
    wanted.map((picture) => ({
      ...picture,
      width: Math.round(picture.width * window.devicePixelRatio),
    })),
  );
  useEffect(() => {
    const watch = () => {
      const pictures = JSON.parse(wantedKey) as ReadonlyArray<WantedPicture>;
      watchCall(document.hidden ? [] : pictures);
    };
    const timer = window.setTimeout(watch, SETTLE_MS);
    document.addEventListener("visibilitychange", watch);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", watch);
    };
  }, [wantedKey]);
  useEffect(() => () => watchCall([]), []);
}
