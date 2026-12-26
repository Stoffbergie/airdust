import type { AttachmentView, MailThreadMessage } from "@airdust/contracts";

/** A file of a mail that a printer takes as it is. */
export interface PrintableFile {
  readonly key: string;
  readonly itemId: string;
  readonly partId: string;
  readonly name: string;
  /** Who sent the mail and when, to tell apart files that share a name. */
  readonly source: string;
}

function isPrintable({ mimeType, isDownloaded, isInline }: AttachmentView): boolean {
  const type = mimeType.toLowerCase();
  const isPaper = type === "application/pdf" || /^image\/(?:png|jpe?g|gif|tiff)$/.test(type);
  return isPaper && isDownloaded && !isInline;
}

/** Lists the PDFs and pictures of mails that can be printed along with them. */
export function listPrintableFiles(mails: ReadonlyArray<MailThreadMessage>): Array<PrintableFile> {
  return mails.flatMap((mail) => {
    const sender = mail.senderName || mail.senderEmail;
    const source = `${sender}, ${mail.time}`;
    return mail.attachments.filter(isPrintable).map((file) => ({
      key: `${mail.id}:${file.id}`,
      itemId: mail.id,
      partId: file.id,
      name: file.name,
      source,
    }));
  });
}
