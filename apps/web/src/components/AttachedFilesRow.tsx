import { useState } from "react";

import { formatFileSize } from "../lib/fileSize.ts";
import { toUnsentFileUrl } from "../lib/messageFiles.ts";
import { isPicture } from "../lib/outgoingFiles.ts";
import type { AttachedFileItem } from "../lib/workspaceTypes.ts";
import { AttachmentChip } from "./ui/attachment-chip.tsx";
import { FileKindIcon } from "./ui/file-kind-icon.tsx";
import { VideoStill } from "./VideoStill.tsx";

/** A small picture of a file, or a sign of its kind when it has none or cannot be shown. */
function SmallPicture({ file }: { readonly file: AttachedFileItem }) {
  const [isBroken, setIsBroken] = useState(false);
  const src = toUnsentFileUrl(file.id);
  const isVideo = file.mimeType.startsWith("video/");
  if (isBroken || (!isVideo && !isPicture(file)))
    return <FileKindIcon name={file.name} size={16} />;
  const onError = () => setIsBroken(true);
  return (
    <span className="-ml-1 h-6 w-6 overflow-hidden rounded-[6px] bg-ink/8">
      {isVideo ? (
        <VideoStill src={src} onError={onError} />
      ) : (
        <img src={src} alt="" onError={onError} className="h-full w-full object-cover" />
      )}
    </span>
  );
}

/** The files on an unfinished mail, each with a way to take it off again. */
export function AttachedFilesRow(props: {
  readonly files: ReadonlyArray<AttachedFileItem>;
  readonly isAttaching: boolean;
  readonly onChange: (files: ReadonlyArray<AttachedFileItem>) => void;
}) {
  if (props.files.length === 0 && !props.isAttaching) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {props.files.map((file) => (
        <AttachmentChip
          key={file.id}
          name={file.name}
          size={formatFileSize(file.sizeBytes)}
          picture={<SmallPicture file={file} />}
          onRemove={() => props.onChange(props.files.filter(({ id }) => id !== file.id))}
        />
      ))}
      {props.isAttaching && <span className="text-[12.5px] text-ink-muted">Attaching…</span>}
    </div>
  );
}
