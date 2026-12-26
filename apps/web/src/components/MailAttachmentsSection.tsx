import { toast } from "@ui-sdk/react/toast";
import { Download, ExternalLink, Eye, FileText } from "lucide-react";
import { useState } from "react";

import type { AttachmentView } from "@airdust/contracts";

import { openFile, saveFile } from "../lib/fileTransfers.ts";
import { MailImageLightbox } from "./MailImageLightbox.tsx";
import { FileName } from "./ui/file-name.tsx";

const RASTER_IMAGE_MIMES = new Set([
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/gif",
  "image/webp",
  "image/avif",
]);

function isPreviewableImage(att: AttachmentView): boolean {
  return att.isDownloaded && RASTER_IMAGE_MIMES.has(att.mimeType.toLowerCase());
}

function inlineAttachmentUrl(itemId: string, attId: string): string {
  return `/api/attachments/${encodeURIComponent(itemId)}/${encodeURIComponent(attId)}?inline=1`;
}

async function handleAttachmentOpen(
  itemId: string,
  att: AttachmentView,
  mode: "quickLook" | "open",
) {
  const res = await openFile({ itemId, partId: att.id }, mode);
  if (res.isCancelled === true) return;
  if (!res.ok) {
    toast(res.error ?? "Attachment not downloaded yet");
    return;
  }
  if (res.action === "revealed") {
    toast(`Revealed ${res.filename ?? att.name} in Finder`);
  }
}

async function handleAttachmentSave(itemId: string, att: AttachmentView) {
  const res = await saveFile({ itemId, partId: att.id });
  if (res.isCancelled === true) return;
  if (!res.ok) {
    toast(res.error ?? "Attachment not downloaded yet");
    return;
  }
  toast(`Saved ${res.filename ?? att.name} to Downloads`);
}

function ImageAttachmentTile(props: {
  readonly itemId: string;
  readonly att: AttachmentView;
  readonly single: boolean;
  readonly onEnlarge: (att: AttachmentView) => void;
}) {
  const { itemId, att, single, onEnlarge } = props;
  const src = inlineAttachmentUrl(itemId, att.id);
  return (
    <div className={single ? "max-w-[440px]" : "min-w-0"}>
      <button
        type="button"
        onClick={() => onEnlarge(att)}
        aria-label={`Preview ${att.name}`}
        className="group relative block w-full cursor-zoom-in overflow-hidden rounded-[10px] border border-hairline bg-surface-subtle text-left transition-colors hover:border-hairline-strong"
      >
        <img
          src={src}
          alt={att.name}
          loading="lazy"
          className={
            single
              ? "block max-h-[300px] w-full bg-surface-subtle object-contain"
              : "block aspect-[4/3] w-full bg-surface-subtle object-cover"
          }
        />
      </button>
      <div className="mt-1.5 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div title={att.name} className="truncate text-[12.5px] font-medium text-ink">
            {att.name}
          </div>
          <div className="text-[11.5px] text-ink-muted tabular-nums">{att.sizeLabel}</div>
        </div>
        <div className="inline-flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            aria-label={`Save ${att.name}`}
            onClick={() => void handleAttachmentSave(itemId, att)}
            className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-[5px] text-ink-muted hover:bg-surface-selected hover:text-ink"
          >
            <Download size={12.5} />
          </button>
          <button
            type="button"
            aria-label={`Open ${att.name}`}
            onClick={() => void handleAttachmentOpen(itemId, att, "open")}
            className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-[5px] text-ink-muted hover:bg-surface-selected hover:text-ink"
          >
            <ExternalLink size={12} />
          </button>
        </div>
      </div>
    </div>
  );
}

function PdfAttachmentCard({
  itemId,
  att,
}: {
  readonly itemId: string;
  readonly att: AttachmentView;
}) {
  return (
    <div className="w-[224px]">
      <button
        type="button"
        onClick={() => void handleAttachmentOpen(itemId, att, "quickLook")}
        className="flex h-[126px] w-[224px] cursor-pointer flex-col justify-between rounded-[10px] p-4 text-left text-white shadow-[0_8px_22px_-8px_rgba(24,36,96,0.28),inset_0_0_0_1px_rgba(255,255,255,0.12)] transition-transform hover:scale-[1.01]"
        style={{ background: "var(--deck-grad)" }}
      >
        <div className="flex items-center justify-between text-[10px] tracking-[0.06em] text-white/75 uppercase">
          <span>PDF Document</span>
          {att.previewPages !== undefined && <span>{String(att.previewPages)} pages</span>}
        </div>
        <div className="flex items-end justify-between gap-3">
          <div className="min-w-0">
            <FileName
              name={att.previewTitle ?? att.name}
              className="max-w-full text-[13.5px] leading-4 font-semibold"
            />
            <div className="mt-1 text-[10.5px] text-white/70">{att.sizeLabel}</div>
          </div>
          <div className="flex items-end gap-1" aria-hidden="true">
            <span className="h-4 w-2 rounded-xs bg-white/30" />
            <span className="h-6 w-2 rounded-xs bg-white/45" />
            <span className="h-8 w-2 rounded-xs bg-white/65" />
            <span
              className="h-10 w-2 rounded-xs"
              style={{ background: "var(--deck-bar-accent)" }}
            />
          </div>
        </div>
      </button>
      <div className="mt-2 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <FileName name={att.name} className="max-w-full text-[13px] font-medium text-ink" />
          <div className="text-[12px] text-ink-muted">{att.sizeLabel} · PDF</div>
        </div>
        <div className="inline-flex shrink-0 items-center gap-1">
          <button
            type="button"
            aria-label={`Quick Look ${att.name}`}
            onClick={() => void handleAttachmentOpen(itemId, att, "quickLook")}
            className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-[6px] text-ink-muted hover:bg-surface-selected hover:text-ink"
          >
            <Eye size={13.5} />
          </button>
          <button
            type="button"
            aria-label={`Open ${att.name}`}
            onClick={() => void handleAttachmentOpen(itemId, att, "open")}
            className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-[6px] text-ink-muted hover:bg-surface-selected hover:text-ink"
          >
            <ExternalLink size={13} />
          </button>
          <button
            type="button"
            aria-label={`Save ${att.name}`}
            onClick={() => void handleAttachmentSave(itemId, att)}
            className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-[6px] text-ink-muted hover:bg-surface-selected hover:text-ink"
          >
            <Download size={13.5} />
          </button>
        </div>
      </div>
    </div>
  );
}

function MissingAttachmentChip({
  itemId,
  att,
}: {
  readonly itemId: string;
  readonly att: AttachmentView;
}) {
  return (
    <button
      type="button"
      onClick={() => void handleAttachmentOpen(itemId, att, "quickLook")}
      className="inline-flex cursor-pointer items-center gap-2 rounded-[7px] border border-hairline px-2 py-1 text-[12.5px] text-ink-muted hover:border-hairline-strong"
    >
      <FileText size={14} strokeWidth={1.8} className="shrink-0" aria-hidden="true" />
      <FileName name={att.name} className="max-w-[200px] font-medium" />
      <span className="text-[11.5px]">Not downloaded in Apple Mail</span>
    </button>
  );
}

function InteractiveAttachmentChip({
  itemId,
  att,
}: {
  readonly itemId: string;
  readonly att: AttachmentView;
}) {
  return (
    <div className="inline-flex items-center gap-1 rounded-[7px] border border-hairline bg-[var(--sheet-canvas)] px-2 py-1 text-[12.5px] text-ink shadow-[var(--shadow-chip)] transition-colors hover:border-hairline-strong hover:bg-surface-hover">
      <button
        type="button"
        onClick={() => void handleAttachmentOpen(itemId, att, "quickLook")}
        className="inline-flex cursor-pointer items-center gap-2 pr-1 text-left"
      >
        <FileText
          size={14}
          strokeWidth={1.8}
          className="shrink-0 text-ink-muted"
          aria-hidden="true"
        />
        <FileName name={att.name} className="max-w-[200px] font-medium text-ink" />
        <span className="text-[11.5px] text-ink-muted tabular-nums">{att.sizeLabel}</span>
      </button>
      <button
        type="button"
        aria-label={`Open ${att.name}`}
        onClick={() => void handleAttachmentOpen(itemId, att, "open")}
        className="inline-flex h-5 w-5 cursor-pointer items-center justify-center rounded-[4px] text-ink-muted hover:bg-surface-selected hover:text-ink"
      >
        <ExternalLink size={11.5} />
      </button>
      <button
        type="button"
        aria-label={`Save ${att.name}`}
        onClick={() => void handleAttachmentSave(itemId, att)}
        className="inline-flex h-5 w-5 cursor-pointer items-center justify-center rounded-[4px] text-ink-muted hover:bg-surface-selected hover:text-ink"
      >
        <Download size={12} />
      </button>
    </div>
  );
}

/** Renders inline image attachment tiles with lightbox preview, PDF cards, and attachment chips. */
export function MailAttachmentsSection({
  itemId,
  attachments,
}: {
  readonly itemId: string;
  readonly attachments: ReadonlyArray<AttachmentView>;
}) {
  const [enlarged, setEnlarged] = useState<AttachmentView | null>(null);
  if (attachments.length === 0) return null;

  const images = attachments.filter(isPreviewableImage);
  const imageIds = new Set(images.map((a) => a.id));
  const pdfPreview = attachments.find((a) => a.isDownloaded && a.mimeType.includes("pdf"));
  const otherAttachments = attachments.filter(
    (a) => !imageIds.has(a.id) && a.id !== pdfPreview?.id,
  );

  return (
    <div className="mt-7 flex flex-col items-start gap-4">
      {images.length > 0 && (
        <div
          className={
            images.length === 1 ? "w-full" : "grid w-full grid-cols-2 gap-3 sm:grid-cols-3"
          }
        >
          {images.map((att) => (
            <ImageAttachmentTile
              key={att.id}
              itemId={itemId}
              att={att}
              single={images.length === 1}
              onEnlarge={setEnlarged}
            />
          ))}
        </div>
      )}
      {pdfPreview !== undefined && <PdfAttachmentCard itemId={itemId} att={pdfPreview} />}
      {otherAttachments.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          {otherAttachments.map((att) =>
            att.isDownloaded ? (
              <InteractiveAttachmentChip key={att.id} itemId={itemId} att={att} />
            ) : (
              <MissingAttachmentChip key={att.id} itemId={itemId} att={att} />
            ),
          )}
        </div>
      )}
      {enlarged !== null && (
        <MailImageLightbox
          src={inlineAttachmentUrl(itemId, enlarged.id)}
          att={enlarged}
          onSave={() => void handleAttachmentSave(itemId, enlarged)}
          onClose={() => setEnlarged(null)}
        />
      )}
    </div>
  );
}
