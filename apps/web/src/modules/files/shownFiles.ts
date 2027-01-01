import { useEffect, useEffectEvent, useState } from "react";

import type { AttachmentView } from "@airdust/contracts";
import { isOfficeType, isPdfType, isTextType, readFileType } from "@airdust/shared/files/fileTypes";

import { openExternalLink } from "../../window/desktopHost.ts";
import { readFileText } from "./fileText.ts";

const TABLE_NAME = /\.(?:csv|tsv)$/i;
const TABLE_TYPES = new Set(["application/csv", "text/csv", "text/tab-separated-values"]);

/** Whether SharePoint has a PDF of a Word, Excel or PowerPoint file to show for it. */
export function isShownAsPdf(file: AttachmentView): boolean {
  return file.isDownloaded && file.webUrl !== undefined && isOfficeType(readFileType(file));
}

/** How the window shows a file over itself, or nothing when only its own app can. */
export function findShownKind(file: AttachmentView) {
  const type = readFileType(file);
  if (isPdfType(type) || isShownAsPdf(file)) return "pdf";
  if (!isTextType(type)) return undefined;
  return TABLE_NAME.test(file.name) || TABLE_TYPES.has(type) ? "table" : "text";
}

/** What can be shown of the start of a file: rows, lines, or nothing. */
export function findStartKind(file: AttachmentView): "table" | "text" | undefined {
  if (!file.isDownloaded) return undefined;
  const kind = findShownKind(file);
  return kind === "pdf" ? undefined : kind;
}

/** Reads the text of a file, and calls `onFail` with whether it was refused when that does not work. */
export function useFileText(
  { itemId, partId }: { readonly itemId: string; readonly partId: string },
  onFail: (isRefused: boolean) => void,
): string | undefined {
  const [text, setText] = useState<string>();
  const fail = useEffectEvent(onFail);
  useEffect(() => {
    const abort = new AbortController();
    const load = async () => {
      const read = await readFileText(itemId, partId, abort.signal).catch(() => undefined);
      if (abort.signal.aborted) return;
      if (read?.text === undefined) fail(read?.isRefused === true);
      else setText(read.text);
    };
    void load();
    return () => abort.abort();
  }, [itemId, partId]);
  return text;
}

/**
 * A shared file that was refused opens where it was shared from. Any other failure is said in
 * place.
 */
export function useShowFailure({ webUrl }: AttachmentView, onClose: () => void) {
  const [hasFailed, setHasFailed] = useState(false);
  const fail = (isRefused: boolean) => {
    if (!isRefused || webUrl === undefined) {
      setHasFailed(true);
      return;
    }
    openExternalLink(webUrl);
    onClose();
  };
  return { hasFailed, fail };
}
