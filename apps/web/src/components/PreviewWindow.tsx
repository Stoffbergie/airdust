import { Dialog, DialogContent, DialogTitle } from "@ui-sdk/react/dialog";
import { toast } from "@ui-sdk/react/toast";
import { ExternalLink, X } from "lucide-react";
import { type ReactNode, useEffect, useRef } from "react";

import type { AttachmentView } from "@airdust/contracts";

import { isDesktopHost, openExternalLink } from "../lib/desktopHost.ts";
import { openFile, openLinkInstead } from "../lib/fileTransfers.ts";
import { toFileUrl } from "../lib/messageFiles.ts";
import { FileName } from "./ui/file-name.tsx";
import { IconButton } from "./ui/icon-button.tsx";
import { DISMISS_MENUS_EVENT } from "./ui/menu-entry.tsx";
import { SaveFileButton } from "./ui/save-file-button.tsx";

/** The whole window over the app that shows one file, with what to do with it at the top. */
export function PreviewWindow(props: {
  readonly itemId: string;
  readonly file: AttachmentView;
  readonly note?: string;
  readonly onClose: () => void;
  readonly children: ReactNode;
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
  const inset = isDesktop ? "pl-[92px]" : "pl-5";
  const openExternal = () => {
    if (!isDesktop) {
      openExternalLink(toFileUrl(itemId, file.id, "whole"));
      return;
    }
    void openFile(ref, "open").then((res) => {
      if (openLinkInstead(file, res)) return;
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
          <span className="shrink-0 text-[13px] text-ink-muted tabular-nums">{props.note}</span>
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
        {props.children}
      </DialogContent>
    </Dialog>
  );
}
