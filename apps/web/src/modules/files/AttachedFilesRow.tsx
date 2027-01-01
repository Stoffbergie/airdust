import { useState } from "react";

import { AttachmentChip } from "../../ui/attachment-chip.tsx";
import { FileKindIcon } from "../../ui/icons/file-kind-icon.tsx";
import type { AttachedFileItem } from "../../workspace/workspaceTypes.ts";
import { toUnsentFileUrl } from "../chat/messages/messageFiles.ts";
import { useFileRetries } from "./fileRetries.ts";
import { formatFileSize } from "./fileSize.ts";
import { VideoStill } from "./VideoStill.tsx";

function SmallPhoto(props: { readonly src: string; readonly onGiveUp: () => void }) {
  const { tries, onError } = useFileRetries(props.src, props.onGiveUp);
  return (
    <img
      key={tries}
      src={props.src}
      alt=""
      onError={onError}
      className="h-full w-full object-cover"
    />
  );
}

/** A small picture of a file, or a sign of its kind when it has none or cannot be shown. */
function SmallPicture({ file }: { readonly file: AttachedFileItem }) {
  const [isBroken, setIsBroken] = useState(false);
  const src = toUnsentFileUrl(file.id);
  const isVideo = file.mimeType.startsWith("video/");
  if (isBroken || (!isVideo && !file.mimeType.startsWith("image/")))
    return <FileKindIcon name={file.name} size={16} />;
  const onGiveUp = () => setIsBroken(true);
  return (
    <span className="-ml-1 h-6 w-6 overflow-hidden rounded-[6px] bg-ink/8">
      {isVideo ? (
        <VideoStill src={src} onGiveUp={onGiveUp} />
      ) : (
        <SmallPhoto src={src} onGiveUp={onGiveUp} />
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
