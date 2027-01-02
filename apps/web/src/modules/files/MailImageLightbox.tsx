// @effect-diagnostics globalDate:off
import { Dialog, DialogBackdrop, DialogContent, DialogTitle } from "@ui-sdk/react/dialog";
import { type CSSProperties, useEffect, useRef, useState } from "react";

import type { AttachmentView } from "@airdust/contracts";

import { useOwnBackdrop } from "../../ui/behaviour/overlayScrim.ts";
import { FileName } from "../../ui/file-name.tsx";
import { HeaderWords } from "../../ui/header-words.tsx";
import { Icon } from "../../ui/icons/icon.tsx";
import { DISMISS_MENUS_EVENT } from "../../ui/popups/menu-entry.tsx";
import { openExternalLink } from "../../window/desktopHost.ts";
import { isStillComing } from "../chat/messages/messageFiles.ts";
import { cancelFile, type FileTransfer, useFileTransfer } from "./fileTransfers.ts";

const PILL_BUTTON =
  "ml-1 inline-flex cursor-pointer items-center gap-1 rounded-full bg-white/15 px-2.5 py-0.5 text-[11.5px] font-medium hover:bg-white/25";

/** What Teams and Slack call a pasted picture, which has no name of its own. */
const PASTED_PICTURE_NAME = /^image(?:\.[a-z]+)?$/i;

function describeLightboxSave(
  name: string,
  transfer: FileTransfer | undefined,
): { readonly text: string; readonly label: string; readonly title: string } {
  if (transfer?.state === "running") {
    if (transfer.action !== "save") {
      return {
        text: "Save",
        label: `Wait for ${name} to finish opening`,
        title: "Wait for file to finish opening",
      };
    }
    return {
      text: "Cancel",
      label: `Stop downloading ${name}`,
      title: "Stop downloading",
    };
  }
  if (transfer?.state === "saved") {
    const confirmed = transfer.isConfirmed;
    return {
      text: confirmed ? "Saved" : "Started",
      label: confirmed ? `Saved ${name} to Downloads` : `Download started for ${name}`,
      title: confirmed ? "Saved to Downloads" : "Download started",
    };
  }
  if (transfer?.state === "failed" && transfer.action === "save") {
    return { text: "Retry", label: `Retry downloading ${name}`, title: "Couldn’t download" };
  }
  return { text: "Save", label: `Save ${name}`, title: "Save" };
}

function LightboxSaveIcon(props: { readonly transfer: FileTransfer | undefined }) {
  if (props.transfer?.state === "running" && props.transfer.action === "save") {
    return <Icon name="x" size="tiny" />;
  }
  if (props.transfer?.state === "saved") return <Icon name="check" size="tiny" />;
  return <Icon name="download" size="tiny" />;
}

function LightboxSaveButton(props: {
  readonly itemId: string;
  readonly att: AttachmentView;
  readonly onSave: () => void;
}) {
  const ref = { itemId: props.itemId, partId: props.att.id };
  const transfer = useFileTransfer(ref);
  const copy = describeLightboxSave(props.att.name, transfer);
  const isSaving = transfer?.state === "running" && transfer.action === "save";
  const isOpening = transfer?.state === "running" && transfer.action === "open";
  const isSaved = transfer?.state === "saved";

  const handleClick = () => {
    if (isSaving) cancelFile(ref);
    else if (!isSaved && !isOpening) props.onSave();
  };

  return (
    <>
      <button
        type="button"
        disabled={isOpening}
        aria-label={copy.label}
        title={copy.title}
        onClick={handleClick}
        className={`${PILL_BUTTON} disabled:cursor-not-allowed disabled:opacity-45`}
      >
        <LightboxSaveIcon transfer={transfer} />
        <span>{copy.text}</span>
      </button>
      <span role="status" aria-live="polite" className="sr-only">
        {isSaved ? copy.label : ""}
      </span>
    </>
  );
}

/** Says that there is no picture. A shared one can still be opened where it was shared from. */
function LightboxFailure({ webUrl }: { readonly webUrl: string | undefined }) {
  return (
    <div className="airdust-raised flex flex-col items-center gap-3 rounded-[12px] px-6 py-8 text-[14px] text-ink-muted shadow-[var(--shadow-modal)]">
      Could not load this image.
      {webUrl !== undefined && (
        <button
          type="button"
          onClick={() => openExternalLink(webUrl)}
          className="cursor-pointer font-medium text-ink underline underline-offset-2"
        >
          Open it where it was shared
        </button>
      )}
    </div>
  );
}

/** The room the whole photo will take, so that it does not grow once it replaces a small one. */
function measureComing(att: AttachmentView): CSSProperties | undefined {
  const { width = 0, height = 0 } = att;
  if (!isStillComing(att) || width <= 0 || height <= 0) return undefined;
  const ratio = width / height;
  const tallest = `min(82vh, 100vh - 180px) * ${String(ratio)}`;
  return { width: `min(${String(width)}px, 88vw, ${tallest})`, aspectRatio: ratio };
}

/** Fullscreen top-layer lightbox for viewing downloaded image attachments. */
export function MailImageLightbox(props: {
  readonly itemId: string;
  readonly src: string;
  /** The small picture, asked for anew when the whole one cannot be read. */
  readonly previewSrc?: string | undefined;
  readonly att: AttachmentView;
  readonly onSave?: (() => void) | undefined;
  readonly onOpenExternal?: (() => void) | undefined;
  readonly onClose: () => void;
}) {
  useOwnBackdrop();
  const [failedSrcs, setFailedSrcs] = useState<ReadonlySet<string>>(new Set());
  const onCloseRef = useRef(props.onClose);
  useEffect(() => {
    onCloseRef.current = props.onClose;
  }, [props.onClose]);
  useEffect(() => {
    const onDismiss = () => onCloseRef.current();
    window.addEventListener(DISMISS_MENUS_EVENT, onDismiss);
    return () => window.removeEventListener(DISMISS_MENUS_EVENT, onDismiss);
  }, []);
  const [openedAtMs] = useState(() => Date.now());
  const [roomForComing] = useState(() => measureComing(props.att));
  const previewSrc = props.previewSrc && `${props.previewSrc}&asked=${String(openedAtMs)}`;
  const src = [props.src, previewSrc].find((it) => it !== undefined && !failedSrcs.has(it));
  const isDownloading =
    useFileTransfer({ itemId: props.itemId, partId: props.att.id })?.state === "running";
  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogBackdrop className="airdust-backdrop-enter fixed inset-0 z-50 bg-black/70 backdrop-blur-[2px]" />
      <DialogContent className="airdust-no-drag pointer-events-none fixed inset-0 z-50 flex flex-col items-center justify-center p-10 outline-none">
        <DialogTitle className="sr-only">{props.att.name}</DialogTitle>
        <div className="relative flex max-h-full max-w-full flex-col items-center gap-3 *:pointer-events-auto">
          {src === undefined ? (
            <LightboxFailure webUrl={props.att.webUrl} />
          ) : (
            <button
              type="button"
              aria-label={`Close preview of ${props.att.name}`}
              onClick={props.onClose}
              className="cursor-zoom-out border-0 bg-transparent p-0"
            >
              <img
                src={src}
                alt={props.att.name}
                style={roomForComing}
                onError={() => setFailedSrcs((failed) => new Set(failed).add(src))}
                className="max-h-[min(82vh,calc(100vh-180px))] max-w-[88vw] rounded-[10px] bg-[var(--sheet-canvas)] object-contain shadow-[var(--shadow-modal)]"
              />
            </button>
          )}
          <div className="flex max-w-[88vw] rounded-[18px] bg-neutral-800/90 [--danger:#ffa3ae] [--ink-muted:white] [--ink:white] [--toolbar-icon:white] has-[[data-said]]:py-1 has-[[data-said]]:pr-1.5">
            <HeaderWords level="window" page={`${props.itemId}/${props.att.id}`} />
          </div>
          <div className="flex items-center gap-2 rounded-full bg-neutral-800/90 px-3.5 py-1.5 text-[12px] text-white shadow-[var(--shadow-modal)] backdrop-blur-md [--focus-ring:white]">
            {!PASTED_PICTURE_NAME.test(props.att.name) && (
              <FileName name={props.att.name} className="max-w-[280px] font-medium" />
            )}
            {props.att.sizeLabel !== "" && (
              <span className="text-white/65 tabular-nums">{props.att.sizeLabel}</span>
            )}
            {props.onSave !== undefined && (
              <LightboxSaveButton itemId={props.itemId} att={props.att} onSave={props.onSave} />
            )}
            {props.onOpenExternal !== undefined && (
              <button
                type="button"
                disabled={isDownloading}
                title={isDownloading ? "Wait for the download to finish" : undefined}
                onClick={props.onOpenExternal}
                className={`${PILL_BUTTON} disabled:cursor-not-allowed disabled:opacity-45`}
              >
                <Icon name="arrow-up-right" size="tiny" />
                <span>Open</span>
              </button>
            )}
            <button
              type="button"
              aria-label="Close image preview"
              onClick={props.onClose}
              className="inline-flex h-5 w-5 cursor-pointer items-center justify-center rounded-full hover:bg-white/20"
            >
              <Icon name="x" size="tiny" />
            </button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
