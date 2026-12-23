import { formatFileSize } from "../lib/outgoingFiles.ts";
import type { AttachedFileItem } from "../lib/workspaceTypes.ts";
import { AttachmentChip } from "./ui/attachment-chip.tsx";

/** The files on an unfinished mail, each with a way to take it off again. */
export function AttachedFilesRow(props: {
  readonly files: ReadonlyArray<AttachedFileItem>;
  readonly isAttaching: boolean;
  readonly onChange: (files: ReadonlyArray<AttachedFileItem>) => void;
}) {
  if (props.files.length === 0 && !props.isAttaching) return null;
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      {props.files.map((file) => (
        <AttachmentChip
          key={file.id}
          name={file.name}
          size={formatFileSize(file.sizeBytes)}
          onRemove={() => props.onChange(props.files.filter(({ id }) => id !== file.id))}
        />
      ))}
      {props.isAttaching && <span className="text-[12.5px] text-ink-muted">Attaching…</span>}
    </div>
  );
}
