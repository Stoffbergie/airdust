import { Dialog, DialogBackdrop, DialogContent, DialogTitle } from "@ui-sdk/react/dialog";
import { ArrowUpRight, Download, X } from "lucide-react";
import { useState } from "react";

import type { AttachmentView } from "@airdust/contracts";

import { FileName } from "./ui/file-name.tsx";

/** Fullscreen top-layer lightbox for viewing downloaded image attachments. */
export function MailImageLightbox(props: {
  readonly src: string;
  readonly att: AttachmentView;
  readonly onSave?: (() => void) | undefined;
  readonly onOpenExternal?: (() => void) | undefined;
  readonly onClose: () => void;
}) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const hasFailed = failedSrc === props.src;
  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogBackdrop className="airdust-backdrop-enter fixed inset-0 z-50 bg-black/70 backdrop-blur-[2px]" />
      <DialogContent className="airdust-no-drag fixed inset-0 z-50 flex flex-col items-center justify-center p-10 outline-none">
        <DialogTitle className="sr-only">{props.att.name}</DialogTitle>
        <div className="relative flex max-h-full max-w-full flex-col items-center gap-3">
          {hasFailed ? (
            <div className="rounded-[12px] bg-[var(--sheet-canvas)] px-6 py-8 text-[14px] text-ink-muted shadow-[var(--shadow-modal)]">
              Could not load this image.
            </div>
          ) : (
            <button
              type="button"
              aria-label={`Close preview of ${props.att.name}`}
              onClick={props.onClose}
              className="cursor-zoom-out border-0 bg-transparent p-0"
            >
              <img
                src={props.src}
                alt={props.att.name}
                onError={() => setFailedSrc(props.src)}
                className="max-h-[82vh] max-w-[88vw] rounded-[10px] bg-[var(--sheet-canvas)] object-contain shadow-[var(--shadow-modal)]"
              />
            </button>
          )}
          <div className="flex items-center gap-2 rounded-full border border-white/15 bg-black/75 px-3.5 py-1.5 text-[12px] text-white backdrop-blur-md">
            <FileName name={props.att.name} className="max-w-[280px] font-medium" />
            <span className="text-white/65 tabular-nums">{props.att.sizeLabel}</span>
            {props.onSave !== undefined && (
              <button
                type="button"
                onClick={props.onSave}
                className="ml-1 inline-flex cursor-pointer items-center gap-1 rounded-full bg-white/15 px-2.5 py-0.5 text-[11.5px] font-medium hover:bg-white/25"
              >
                <Download size={11.5} />
                <span>Save</span>
              </button>
            )}
            {props.onSave === undefined && props.onOpenExternal !== undefined && (
              <button
                type="button"
                onClick={props.onOpenExternal}
                className="ml-1 inline-flex cursor-pointer items-center gap-1 rounded-full bg-white/15 px-2.5 py-0.5 text-[11.5px] font-medium hover:bg-white/25"
              >
                <ArrowUpRight size={11.5} />
                <span>Open</span>
              </button>
            )}
            <button
              type="button"
              aria-label="Close image preview"
              onClick={props.onClose}
              className="inline-flex h-5 w-5 cursor-pointer items-center justify-center rounded-full hover:bg-white/20"
            >
              <X size={12.5} />
            </button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
