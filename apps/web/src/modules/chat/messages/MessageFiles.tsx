import { Fragment, useEffect, useState } from "react";

import type { AttachmentView } from "@airdust/contracts";

import { FileRow } from "../../../ui/file-row.tsx";
import { FilePreview } from "../../files/FilePreview.tsx";
import { FileStartTile } from "../../files/FileStartTile.tsx";
import { PhotoGrid } from "../../files/PhotoGrid.tsx";
import { findShownKind, findStartKind } from "../../files/shownFiles.ts";
import { VideoTile } from "../../files/VideoTile.tsx";
import { VoiceMessage } from "../../voice/VoiceMessage.tsx";
import { VoiceText } from "../../voice/VoiceText.tsx";
import { groupFiles } from "./messageFiles.ts";

const EMPTY_IDS: ReadonlySet<string> = new Set();

function summarizeFiles(itemId: string, files: ReadonlyArray<AttachmentView>): string {
  const parts = files.map(
    (file) =>
      `${file.id}:${String(file.isDownloaded)}:${String(file.sizeBytes)}:${String(file.hasPreview ?? false)}`,
  );
  return `${itemId}|${parts.join(",")}`;
}

/** A file by its name, with its first rows or lines under it when they can be shown. */
function FileEntry(props: {
  readonly itemId: string;
  readonly file: AttachmentView;
  readonly retryUndownloaded: boolean | undefined;
  readonly hasStart: boolean;
  readonly onView: () => void;
}) {
  const { itemId, file, onView } = props;
  const kind = file.isDownloaded ? findShownKind(file) : undefined;
  const startKind = props.hasStart ? findStartKind(file) : undefined;
  return (
    <>
      <FileRow
        itemId={itemId}
        file={file}
        retryUndownloaded={props.retryUndownloaded}
        onView={kind === undefined ? undefined : onView}
      />
      {startKind !== undefined && (
        <FileStartTile
          itemId={itemId}
          file={file}
          isTable={startKind === "table"}
          onOpen={onView}
        />
      )}
    </>
  );
}

/** What came with a message: photos, then videos, sounds and other files. */
export function MessageFiles(props: {
  readonly itemId: string;
  readonly files: ReadonlyArray<AttachmentView>;
  readonly retryUndownloaded?: boolean | undefined;
  /** Shows the first rows of tables and lines of texts. */
  readonly hasStarts?: boolean;
}) {
  const { itemId, files, hasStarts = true } = props;
  const filesKey = summarizeFiles(itemId, files);
  const [notShown, setNotShown] = useState<{
    readonly of: string;
    readonly ids: ReadonlySet<string>;
  }>(() => ({ of: filesKey, ids: EMPTY_IDS }));
  const notShownIds = notShown.of === filesKey ? notShown.ids : EMPTY_IDS;
  const [viewedId, setViewedId] = useState<string>();
  const viewed = files.find((file) => file.id === viewedId);
  const canView = viewed !== undefined && findShownKind(viewed) !== undefined;
  if (viewedId !== undefined && !canView) setViewedId(undefined);
  useEffect(() => {
    const retry = () =>
      setNotShown((current) =>
        current.ids.size === 0 ? current : { of: current.of, ids: EMPTY_IDS },
      );
    window.addEventListener("online", retry);
    return () => window.removeEventListener("online", retry);
  }, []);
  const onNotShown = (fileId: string) =>
    setNotShown((current) => {
      const base = current.of === filesKey ? current.ids : EMPTY_IDS;
      return { of: filesKey, ids: new Set(base).add(fileId) };
    });
  const groups = groupFiles(files, notShownIds);
  return (
    <>
      {groups.photo.length > 0 && (
        <PhotoGrid itemId={itemId} photos={groups.photo} files={files} onNotShown={onNotShown} />
      )}
      {groups.video.map((video) => (
        <VideoTile key={video.id} itemId={itemId} video={video} onNotShown={onNotShown} />
      ))}
      {groups.sound.map((sound) => (
        <div key={sound.id} className="flex w-full min-w-0 flex-col gap-1.5 not-last:pb-1.5">
          <VoiceMessage itemId={itemId} sound={sound} onNotShown={onNotShown} />
          <VoiceText itemId={itemId} sound={sound} />
        </div>
      ))}
      {groups.file.length > 0 && (
        <div className="grid w-full grid-cols-[minmax(0,1fr)] justify-items-start gap-0.5">
          {groups.file.map((file) => (
            <Fragment key={file.id}>
              <FileEntry
                itemId={itemId}
                file={file}
                retryUndownloaded={props.retryUndownloaded}
                hasStart={hasStarts}
                onView={() => setViewedId(file.id)}
              />
              <VoiceText itemId={itemId} sound={file} />
            </Fragment>
          ))}
        </div>
      )}
      {viewed !== undefined && (
        <FilePreview itemId={itemId} file={viewed} onClose={() => setViewedId(undefined)} />
      )}
    </>
  );
}
