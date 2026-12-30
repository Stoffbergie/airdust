import { ExternalLink, X } from "lucide-react";
import { type ReactNode, useEffect, useRef } from "react";

import type { AttachmentView } from "@airdust/contracts";

import { isDesktopHost, openExternalLink } from "../lib/desktopHost.ts";
import { handleFileResult } from "../lib/fileFailures.ts";
import { openFile } from "../lib/fileTransfers.ts";
import { toFileUrl } from "../lib/messageFiles.ts";
import { FileName } from "./ui/file-name.tsx";
import { HeaderWords } from "./ui/header-words.tsx";
import { IconButton } from "./ui/icon-button.tsx";
import { DISMISS_MENUS_EVENT } from "./ui/menu-entry.tsx";
import { OverlayShell } from "./ui/overlay-shell.tsx";
import { SaveFileButton } from "./ui/save-file-button.tsx";

/** A large window in the middle that shows one file, with what to do with it at the top. */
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
  const openExternal = () => {
    if (!isDesktop) {
      openExternalLink(toFileUrl(itemId, file.id, "whole"));
      return;
    }
    void openFile(ref, "open").then((res) => {
      handleFileResult({ itemId, file }, res, "Could not open this file");
    });
  };

  return (
    <OverlayShell
      title={file.name}
      onClose={onClose}
      widthClass="w-[min(1400px,88vw)]"
      heightClass="h-screen"
    >
      <header className="flex h-[54px] shrink-0 items-center gap-2 border-b border-hairline pr-4 pl-5">
        <FileName
          name={file.name}
          className="min-w-0 text-[16px] leading-[22px] font-[650] tracking-[-0.012em]"
        />
        <span className="shrink-0 text-[13px] text-ink-muted tabular-nums">{props.note}</span>
        <HeaderWords level="window" page={`${itemId}/${file.id}`} />
        <div className="ml-auto flex shrink-0 items-center gap-1">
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
    </OverlayShell>
  );
}
