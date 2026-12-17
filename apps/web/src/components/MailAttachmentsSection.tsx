import { toast } from "@ui-sdk/react/toast";
import { Download, ExternalLink, Eye, FileText } from "lucide-react";

import type { AttachmentView } from "@airdust/contracts";

import { openDesktopAttachment, saveDesktopAttachment } from "../lib/desktopHost.ts";

async function handleAttachmentOpen(
  itemId: string,
  att: AttachmentView,
  mode: "quickLook" | "open",
) {
  const res = await openDesktopAttachment(itemId, att.id, mode);
  if (!res.ok) {
    toast(res.error ?? "Attachment not downloaded yet");
    return;
  }
  if (res.action === "revealed") {
    toast(`Revealed ${res.filename ?? att.name} in Finder`);
  }
}

async function handleAttachmentSave(itemId: string, att: AttachmentView) {
  const res = await saveDesktopAttachment(itemId, att.id);
  if (!res.ok) {
    toast(res.error ?? "Attachment not downloaded yet");
    return;
  }
  toast(`Saved ${res.filename ?? att.name} to Downloads`);
}

function PdfAttachmentCard({
  itemId,
  att,
}: {
  readonly itemId: string;
  readonly att: AttachmentView;
}) {
  return (
    <div>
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
            <div className="truncate text-[13.5px] leading-4 font-semibold">
              {att.previewTitle ?? att.name}
            </div>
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
          <div className="truncate text-[13px] font-medium text-ink">{att.name}</div>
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
        <span className="max-w-[200px] truncate font-medium text-ink">{att.name}</span>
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

/** Renders interactive PDF preview cards and attachment chips with Quick Look, Open, and Save. */
export function MailAttachmentsSection({
  itemId,
  attachments,
}: {
  readonly itemId: string;
  readonly attachments: ReadonlyArray<AttachmentView>;
}) {
  if (attachments.length === 0) {
    return null;
  }
  const pdfPreview = attachments.find((a) => a.mimeType.includes("pdf"));
  const otherAttachments =
    pdfPreview !== undefined ? attachments.filter((a) => a.id !== pdfPreview.id) : attachments;

  return (
    <div className="mt-7 flex flex-col items-start gap-3">
      {pdfPreview !== undefined && <PdfAttachmentCard itemId={itemId} att={pdfPreview} />}
      {otherAttachments.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          {otherAttachments.map((att) => (
            <InteractiveAttachmentChip key={att.id} itemId={itemId} att={att} />
          ))}
        </div>
      )}
    </div>
  );
}
