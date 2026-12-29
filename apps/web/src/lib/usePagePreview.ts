import { type RefObject, useEffect, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";

import { useNearView } from "./useNearView.ts";
import { onBackOnline } from "./usePictureFailure.ts";

interface PagePreviewView {
  readonly title: string;
  readonly hasPicture: boolean;
}

const WINDOW: RefObject<HTMLElement | null> = { current: null };
const previews = new Map<string, Promise<PagePreviewView | null>>();

function readPreview(url: string): Promise<PagePreviewView | null> {
  const known = previews.get(url);
  if (known !== undefined) return known;
  const preview = callDaemonRpc<PagePreviewView | null>("chat.previewPage", { url })
    .catch(() => null)
    .then((found) => {
      if (found === null) previews.delete(url);
      return found;
    });
  previews.set(url, preview);
  return preview;
}

/** What a page says about itself, once its card comes into view. Null when it says nothing. */
export function usePagePreview(
  url: string,
  cardRef: RefObject<HTMLElement | null>,
): PagePreviewView | null | undefined {
  const { wasNear } = useNearView(cardRef, WINDOW);
  const [preview, setPreview] = useState<PagePreviewView | null>();
  useEffect(() => {
    if (!wasNear) return;
    let isCurrent = true;
    const read = () =>
      void readPreview(url).then((found) => {
        if (isCurrent) setPreview(found);
      });
    read();
    const stopListening = onBackOnline(read);
    return () => {
      isCurrent = false;
      stopListening();
    };
  }, [url, wasNear]);
  return preview;
}
