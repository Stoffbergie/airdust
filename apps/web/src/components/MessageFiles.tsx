import { useEffect, useState } from "react";

import type { AttachmentView } from "@airdust/contracts";

import { groupFiles } from "../lib/messageFiles.ts";
import { PhotoGrid } from "./PhotoGrid.tsx";
import { FileRow } from "./ui/file-row.tsx";
import { VideoTile } from "./VideoTile.tsx";
import { VoiceMessage } from "./VoiceMessage.tsx";

/** What came with a message: photos, then videos, sounds and other files. */
export function MessageFiles(props: {
  readonly itemId: string;
  readonly files: ReadonlyArray<AttachmentView>;
}) {
  const { itemId } = props;
  const [notShownIds, setNotShownIds] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    const retry = () => setNotShownIds((ids) => (ids.size === 0 ? ids : new Set()));
    window.addEventListener("online", retry);
    return () => window.removeEventListener("online", retry);
  }, []);
  const onNotShown = (fileId: string) => setNotShownIds((ids) => new Set(ids).add(fileId));
  const groups = groupFiles(props.files, notShownIds);
  return (
    <>
      {groups.photo.length > 0 && (
        <PhotoGrid itemId={itemId} photos={groups.photo} onNotShown={onNotShown} />
      )}
      {groups.video.map((video) => (
        <VideoTile key={video.id} itemId={itemId} video={video} onNotShown={onNotShown} />
      ))}
      {groups.sound.map((sound) => (
        <VoiceMessage key={sound.id} itemId={itemId} sound={sound} onNotShown={onNotShown} />
      ))}
      {groups.file.length > 0 && (
        <div className="grid justify-items-start gap-0.5">
          {groups.file.map((file) => (
            <FileRow key={file.id} itemId={itemId} file={file} />
          ))}
        </div>
      )}
    </>
  );
}
