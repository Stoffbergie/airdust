import { Chip } from "./chip.tsx";
import { FileKindIcon } from "./file-kind-icon.tsx";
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
      picture={<FileKindIcon name={name} size={16} />}
      removeLabel={`Remove ${name}`}
      onRemove={onRemove}
    >
      <FileName name={name} />
      <span className="shrink-0 text-[13px] font-normal text-ink-secondary tabular-nums">
        {size}
      </span>
    </Chip>
  );
}
