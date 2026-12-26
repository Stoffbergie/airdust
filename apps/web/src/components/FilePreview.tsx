import { Dialog, DialogContent, DialogTitle } from "@ui-sdk/react/dialog";
import { toast } from "@ui-sdk/react/toast";
import { ExternalLink, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import type { AttachmentView } from "@airdust/contracts";

import { isDesktopHost, openExternalLink } from "../lib/desktopHost.ts";
import { openFile } from "../lib/fileTransfers.ts";
import { toFileUrl } from "../lib/messageFiles.ts";
import { usePdfAddress, usePdfPage } from "../lib/pdfViewer.ts";
import { FileName } from "./ui/file-name.tsx";
import { IconButton } from "./ui/icon-button.tsx";
import { DISMISS_MENUS_EVENT } from "./ui/menu-entry.tsx";
import { SaveFileButton } from "./ui/save-file-button.tsx";

/** No sandbox, because the PDF viewer does not start in one. The daemon only sends real PDFs here. */
function PdfFrame(props: {
  readonly name: string;
  readonly address: string;
  readonly onFail: () => void;
}) {
  return (
    // oxlint-disable-next-line react/iframe-missing-sandbox -- // react-doctor-disable-next-line react-doctor/iframe-missing-sandbox
    <iframe
      title={props.name}
      src={props.address}
      onLoad={({ currentTarget }) => {
        try {
          if (currentTarget.contentDocument?.contentType === "application/json") props.onFail();
        } catch {
          void 0;
        }
      }}
      className="min-h-0 w-full flex-1 border-0"
    />
  );
}

/** Shows a PDF over the whole window, with its pages at the left. */
export function FilePreview(props: {
  readonly itemId: string;
  readonly file: AttachmentView;
  readonly onClose: () => void;
}) {
  const { itemId, file, onClose } = props;
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);
  useEffect(() => {
    const onDismiss = () => onCloseRef.current();
    window.addEventListener(DISMISS_MENUS_EVENT, onDismiss);
    return () => window.removeEventListener(DISMISS_MENUS_EVENT, onDismiss);
  }, []);
  const ref = { itemId, partId: file.id };
  const isDesktop = isDesktopHost();
  const pageRef = useRef<number | undefined>(undefined);
  const { address, themeKey } = usePdfAddress(itemId, file.id, pageRef, isDesktop);
  const shown = usePdfPage(onClose, isDesktop, themeKey);
  useEffect(() => {
    if (shown !== undefined) pageRef.current = shown.page;
  }, [shown]);
  const [hasFailed, setHasFailed] = useState(() => !navigator.pdfViewerEnabled);
  const inset = isDesktop ? "pl-[92px]" : "pl-5";
  const pages = file.previewPages === undefined ? "" : `${String(file.previewPages)} pages`;
  const openExternal = () => {
    if (!isDesktop) {
      openExternalLink(toFileUrl(itemId, file.id, "whole"));
      return;
    }
    void openFile(ref, "open").then((res) => {
      if (!res.ok && res.isCancelled !== true) {
        toast(res.error ?? "Could not open this file");
      }
    });
  };

  return (
    <Dialog open onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogContent className="airdust-backdrop-enter fixed inset-0 z-50 flex flex-col bg-[var(--sheet-canvas)] text-ink outline-none">
        <header
          className={`airdust-drag-region flex h-[54px] shrink-0 items-center gap-2 border-b border-hairline pr-4 ${inset}`}
        >
          <DialogTitle className="min-w-0 text-[16px] leading-[22px] font-[650] tracking-[-0.012em]">
            <FileName name={file.name} />
          </DialogTitle>
          <span className="shrink-0 text-[13px] text-ink-muted tabular-nums">
            {shown === undefined ? pages : `Page ${String(shown.page)} of ${String(shown.count)}`}
          </span>
          <div className="airdust-no-drag ml-auto flex shrink-0 items-center gap-1">
            <IconButton
              label={isDesktop ? "Open in its app" : "Open in new tab"}
              onClick={openExternal}
            >
              <ExternalLink size={16} strokeWidth={1.75} />
            </IconButton>
            <SaveFileButton itemId={itemId} file={file} />
            <span className="mx-1 h-[18px] w-px bg-hairline-strong" />
            <IconButton label="Close" shortcut={isDesktop ? "Esc" : undefined} onClick={onClose}>
              <X size={16} strokeWidth={1.75} />
            </IconButton>
          </div>
        </header>
        {hasFailed ? (
          <p className="m-auto text-[14px] text-ink-muted">This file can’t be shown here.</p>
        ) : (
          <PdfFrame
            key={isDesktop ? themeKey : "browser"}
            name={file.name}
            address={address}
            onFail={() => setHasFailed(true)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
