import { FileText, X } from "lucide-react";

import { FileName } from "./file-name.tsx";

interface AttachmentChipProps {
  readonly name: string;
  readonly size: string;
  readonly onRemove?: () => void;
}

export function AttachmentChip({ name, size, onRemove }: AttachmentChipProps) {
  return (
    <span className="inline-flex max-w-full min-w-0 items-center gap-2 rounded-[7px] border border-hairline bg-[var(--sheet-canvas)] px-2.5 py-1.5 text-[12.5px] text-ink shadow-[var(--shadow-chip)] transition-colors hover:border-hairline-strong hover:bg-surface-hover">
      <FileText
        size={14}
        strokeWidth={1.8}
        className="shrink-0 text-ink-muted"
        aria-hidden="true"
      />
      <FileName name={name} />
      <span className="shrink-0 text-[11.5px] text-ink-muted tabular-nums">{size}</span>
      {onRemove !== undefined && (
        <button
          type="button"
          onClick={onRemove}
          aria-label={`Remove ${name}`}
          className="inline-flex h-4 w-4 shrink-0 cursor-pointer items-center justify-center rounded-[4px] text-ink-muted transition-colors hover:bg-surface-selected hover:text-ink"
        >
          <X size={11} strokeWidth={2.2} />
        </button>
      )}
    </span>
  );
}
