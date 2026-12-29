import { useEffect, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";

import { onBackOnline } from "./usePictureFailure.ts";

interface PagePreviewView {
  readonly title: string;
  readonly hasPicture: boolean;
}

const previews = new Map<string, Promise<PagePreviewView | null>>();

/** Asks what a page says about itself. An answer is kept, and a failure is asked for again. */
export function readPagePreview(url: string): Promise<PagePreviewView | null> {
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

/** The local address of the picture of a page. */
export function toPagePictureUrl(url: string): string {
  return `/api/page-picture?url=${encodeURIComponent(url)}`;
}

/** What a page says about itself, once that is wanted. Null when it says nothing. */
export function usePagePreview(url: string, isWanted: boolean): PagePreviewView | null | undefined {
  const [preview, setPreview] = useState<PagePreviewView | null>();
  useEffect(() => {
    if (!isWanted) return;
    let isCurrent = true;
    const read = () =>
      void readPagePreview(url).then((found) => {
        if (isCurrent) setPreview(found);
      });
    read();
    const stopListening = onBackOnline(read);
    return () => {
      isCurrent = false;
      stopListening();
    };
  }, [url, isWanted]);
  return preview;
}
