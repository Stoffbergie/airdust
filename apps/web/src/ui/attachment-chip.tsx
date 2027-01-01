import type { ReactNode } from "react";

import { Chip } from "./chip.tsx";
import { FileName } from "./file-name.tsx";
import { FileKindIcon } from "./icons/file-kind-icon.tsx";

interface AttachmentChipProps {
  readonly name: string;
  readonly size: string;
  /** A small picture of the file itself, instead of what kind it is. */
  readonly picture?: ReactNode;
  readonly onRemove?: () => void;
}

export function AttachmentChip({ name, size, picture, onRemove }: AttachmentChipProps) {
  return (
    <Chip
      shape="thing"
      picture={picture ?? <FileKindIcon name={name} size={16} />}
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
