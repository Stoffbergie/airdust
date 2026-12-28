import { useState } from "react";

import type { CallPersonView } from "@airdust/contracts";

import { MOST_CAMERAS } from "./pictureLines.ts";

/** Who speaks now, and everyone who ever did, the last one first. */
interface Spoke {
  readonly now: string;
  readonly ids: ReadonlyArray<string>;
}

/**
 * Whose cameras are shown when there are more than Teams sends at once: those of whoever spoke
 * last. They keep the order of the list, so tiles do not jump around.
 */
export function usePickedCameras(
  withCamera: ReadonlyArray<CallPersonView>,
  speakerIds: ReadonlySet<string>,
): ReadonlyArray<CallPersonView> {
  const [spoke, setSpoke] = useState<Spoke>({ now: "", ids: [] });
  const now = [...speakerIds].join();
  if (now !== spoke.now) {
    setSpoke({ now, ids: [...speakerIds, ...spoke.ids.filter((id) => !speakerIds.has(id))] });
  }
  if (withCamera.length <= MOST_CAMERAS) return withCamera;
  const ids = new Set(withCamera.map(({ id }) => id));
  const recent = spoke.ids.filter((id) => ids.has(id));
  const picked = new Set([...new Set([...recent, ...ids])].slice(0, MOST_CAMERAS));
  return withCamera.filter(({ id }) => picked.has(id));
}
