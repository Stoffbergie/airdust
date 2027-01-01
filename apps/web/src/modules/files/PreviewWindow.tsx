import { type ReactNode, useEffect, useRef } from "react";

import type { AttachmentView } from "@airdust/contracts";

import { IconButton } from "../../ui/controls/icon-button.tsx";
import { SaveFileButton } from "../../ui/controls/save-file-button.tsx";
import { FileName } from "../../ui/file-name.tsx";
import { HeaderWords } from "../../ui/header-words.tsx";
import { Icon } from "../../ui/icons/icon.tsx";
import { DISMISS_MENUS_EVENT } from "../../ui/popups/menu-entry.tsx";
import { OverlayShell } from "../../ui/popups/overlay-shell.tsx";
import { isDesktopHost, openExternalLink } from "../../window/desktopHost.ts";
import { toFileUrl } from "../chat/messages/messageFiles.ts";
import { handleFileResult } from "./fileFailures.ts";
import { openFile } from "./fileTransfers.ts";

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
            <Icon name="open" />
          </IconButton>
          <SaveFileButton itemId={itemId} file={file} />
          <span className="mx-1 h-[18px] w-px bg-hairline-strong" />
          <IconButton label="Close" shortcut={isDesktop ? "Esc" : undefined} onClick={onClose}>
            <Icon name="x" />
          </IconButton>
        </div>
      </header>
      {props.children}
    </OverlayShell>
  );
}
