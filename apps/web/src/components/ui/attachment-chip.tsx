import { FileText } from "lucide-react";

import { Chip } from "./chip.tsx";
import { FileName } from "./file-name.tsx";

interface AttachmentChipProps {
  readonly name: string;
  readonly size: string;
  readonly onRemove?: () => void;
}

export function AttachmentChip({ name, size, onRemove }: AttachmentChipProps) {
  return (
    <Chip
      shape="thing"
      picture={<FileText size={15} strokeWidth={1.7} aria-hidden="true" />}
      removeLabel={`Remove ${name}`}
      onRemove={onRemove}
    >
      <FileName name={name} />
      <span className="shrink-0 text-[13px] font-normal text-ink-muted tabular-nums">{size}</span>
    </Chip>
  );
}
