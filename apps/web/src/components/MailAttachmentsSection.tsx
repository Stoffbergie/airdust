import type { AttachmentView } from "@airdust/contracts";

import { AttachmentChip } from "./ui/attachment-chip.tsx";

/** Renders PDF preview deck card and remaining attachment chips parsed from local `.emlx` files. */
export function MailAttachmentsSection({
  attachments,
}: {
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
      {pdfPreview !== undefined && (
        <div>
          <div
            className="flex h-[126px] w-[224px] flex-col justify-between rounded-[10px] p-4 text-white shadow-[0_8px_22px_-8px_rgba(24,36,96,0.28),inset_0_0_0_1px_rgba(255,255,255,0.12)]"
            style={{ background: "var(--deck-grad)" }}
          >
            <div className="flex items-center justify-between text-[10px] tracking-[0.06em] text-white/75 uppercase">
              <span>PDF Document</span>
              {pdfPreview.previewPages !== undefined && (
                <span>{String(pdfPreview.previewPages)} pages</span>
              )}
            </div>
            <div className="flex items-end justify-between gap-3">
              <div className="min-w-0">
                <div className="truncate text-[13.5px] leading-4 font-semibold">
                  {pdfPreview.previewTitle ?? pdfPreview.name}
                </div>
                <div className="mt-1 text-[10.5px] text-white/70">{pdfPreview.sizeLabel}</div>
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
          </div>
          <div className="mt-2 text-[13px] font-medium text-ink">{pdfPreview.name}</div>
          <div className="text-[12px] text-ink-muted">{pdfPreview.sizeLabel} · PDF</div>
        </div>
      )}
      {otherAttachments.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          {otherAttachments.map((att) => (
            <AttachmentChip key={att.id} name={att.name} size={att.sizeLabel} />
          ))}
        </div>
      )}
    </div>
  );
}
