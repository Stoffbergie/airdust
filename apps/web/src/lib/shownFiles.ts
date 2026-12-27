import { useEffect, useState } from "react";

import type { AttachmentView } from "@airdust/contracts";
import { isPdfType, isTextType, readFileType } from "@airdust/shared/fileTypes";

import { readFileText } from "./fileText.ts";

const TABLE_NAME = /\.(?:csv|tsv)$/i;
const TABLE_TYPES = new Set(["application/csv", "text/csv", "text/tab-separated-values"]);

/** How the window shows a file over itself, or nothing when only its own app can. */
export function findShownKind(file: AttachmentView) {
  const type = readFileType(file);
  if (isPdfType(type)) return "pdf";
  if (!isTextType(type)) return undefined;
  return TABLE_NAME.test(file.name) || TABLE_TYPES.has(type) ? "table" : "text";
}

/** Reads the text of a file. It is `null` when the file cannot be read. */
export function useFileText(itemId: string, partId: string): string | null | undefined {
  const [text, setText] = useState<string | null>();
  useEffect(() => {
    const abort = new AbortController();
    const load = async () => {
      const read = await readFileText(itemId, partId, abort.signal).catch(() => null);
      if (!abort.signal.aborted) setText(read);
    };
    void load();
    return () => abort.abort();
  }, [itemId, partId]);
  return text;
}
