import { useMemo } from "react";

import type { AttachmentView } from "@airdust/contracts";

import { MessageFiles } from "../../chat/messages/MessageFiles.tsx";
import { findShownKind } from "../../files/shownFiles.ts";
import { MailPdfCard } from "./MailPdfCard.tsx";

function isShownAsCard(file: AttachmentView): boolean {
  return file.isDownloaded && findShownKind(file) === "pdf";
}

/** Says why a file cannot be opened yet, in the place of its size. */
function noteMissing(file: AttachmentView): AttachmentView {
  return file.isDownloaded ? file : { ...file, sizeLabel: "Not downloaded in Apple Mail" };
}

/** What came with a mail: photos, video and sound as in a chat, PDFs as cards, the rest as rows. */
export function MailAttachmentsSection(props: {
  readonly itemId: string;
  readonly attachments: ReadonlyArray<AttachmentView>;
}) {
  const { itemId, attachments } = props;
  const others = useMemo(
    () => attachments.filter((file) => !isShownAsCard(file)).map(noteMissing),
    [attachments],
  );
  if (attachments.length === 0) return null;
  const pdfs = attachments.filter(isShownAsCard);
  return (
    <div className="mt-4 grid grid-cols-[minmax(0,1fr)] justify-items-start gap-3">
      <MessageFiles itemId={itemId} files={others} retryUndownloaded hasStarts={false} />
      {pdfs.length > 0 && (
        <div className="flex max-w-full flex-wrap gap-4">
          {pdfs.map((pdf) => (
            <MailPdfCard key={pdf.id} itemId={itemId} file={pdf} />
          ))}
        </div>
      )}
    </div>
  );
}
