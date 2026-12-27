import type { AttachmentView } from "@airdust/contracts";

import { findShownKind } from "../lib/shownFiles.ts";
import { PdfPreview } from "./PdfPreview.tsx";
import { PreviewWindow } from "./PreviewWindow.tsx";
import { TextPreview } from "./TextPreview.tsx";

/** Shows a file over the whole window: a PDF, a table or a text. */
export function FilePreview(props: {
  readonly itemId: string;
  readonly file: AttachmentView;
  readonly onClose: () => void;
}) {
  const kind = findShownKind(props.file);
  if (kind === "pdf") return <PdfPreview {...props} />;
  if (kind === undefined) return undefined;
  return (
    <PreviewWindow {...props}>
      <TextPreview {...props} isTable={kind === "table"} />
    </PreviewWindow>
  );
}
