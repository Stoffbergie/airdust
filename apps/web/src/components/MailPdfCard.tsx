import { toast } from "@ui-sdk/react/toast";
import { ExternalLink, Eye } from "lucide-react";
import { useState } from "react";

import type { AttachmentView } from "@airdust/contracts";

import { isDesktopHost, openExternalLink } from "../lib/desktopHost.ts";
import { openFile } from "../lib/fileTransfers.ts";
import { toFileUrl } from "../lib/messageFiles.ts";
import { FilePreview } from "./FilePreview.tsx";
import { FileName } from "./ui/file-name.tsx";
import { IconButton } from "./ui/icon-button.tsx";
import { SaveFileButton } from "./ui/save-file-button.tsx";

const BAR = "w-2 rounded-xs";

/** A PDF that came with a mail, as a cover that opens it in a large window. */
export function MailPdfCard(props: { readonly itemId: string; readonly file: AttachmentView }) {
  const { itemId, file } = props;
  const [isPreviewed, setIsPreviewed] = useState(false);
  const preview = () => setIsPreviewed(true);

  const isDesktop = isDesktopHost();
  const openExternal = () => {
    if (!isDesktop) {
      openExternalLink(toFileUrl(itemId, file.id, "whole"));
      return;
    }
    void openFile({ itemId, partId: file.id }, "open").then((res) => {
      if (!res.ok && res.isCancelled !== true) {
        toast(res.error ?? "Could not open this file");
      }
    });
  };

  return (
    <div className="w-[264px] max-w-full">
      <button
        type="button"
        aria-label={`Preview ${file.name}`}
        onClick={preview}
        style={{ background: "var(--deck-grad)" }}
        className="flex h-[142px] w-full cursor-pointer flex-col justify-between rounded-[10px] p-4 text-left text-white shadow-[0_8px_22px_-8px_rgba(24,36,96,0.28),inset_0_0_0_1px_rgba(255,255,255,0.12)]"
      >
        <span className="flex items-center justify-between text-[10px] tracking-[0.06em] text-white/75 uppercase">
          <span>PDF Document</span>
          {file.previewPages !== undefined && <span>{String(file.previewPages)} pages</span>}
        </span>
        <span className="flex items-end justify-between gap-3">
          <FileName
            name={file.previewTitle ?? file.name}
            className="min-w-0 text-[13.5px] leading-4 font-semibold"
          />
          <span className="flex items-end gap-1" aria-hidden="true">
            <span className={`${BAR} h-4 bg-white/30`} />
            <span className={`${BAR} h-6 bg-white/45`} />
            <span className={`${BAR} h-8 bg-white/65`} />
            <span className={`${BAR} h-10`} style={{ background: "var(--deck-bar-accent)" }} />
          </span>
        </span>
      </button>
      <div className="mt-2 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <FileName name={file.name} className="max-w-full text-[13px] font-medium text-ink" />
          <div className="text-[12px] text-ink-muted">{file.sizeLabel} · PDF</div>
        </div>
        <div className="flex shrink-0 items-center">
          <IconButton label="Preview" onClick={preview}>
            <Eye size={16} strokeWidth={1.75} />
          </IconButton>
          <IconButton
            label={isDesktop ? "Open in its app" : "Open in new tab"}
            onClick={openExternal}
          >
            <ExternalLink size={16} strokeWidth={1.75} />
          </IconButton>
          <SaveFileButton itemId={itemId} file={file} />
        </div>
      </div>
      {isPreviewed && (
        <FilePreview itemId={itemId} file={file} onClose={() => setIsPreviewed(false)} />
      )}
    </div>
  );
}
