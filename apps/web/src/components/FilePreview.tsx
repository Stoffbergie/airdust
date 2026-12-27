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
  const { itemId, file } = props;
  const kind = findShownKind(file);
  if (kind === "pdf") return <PdfPreview {...props} />;
  return (
    <PreviewWindow {...props}>
      <TextPreview itemId={itemId} partId={file.id} isTable={kind === "table"} />
    </PreviewWindow>
  );
}
