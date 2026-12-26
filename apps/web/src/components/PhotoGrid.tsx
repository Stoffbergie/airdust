import { toast } from "@ui-sdk/react/toast";
import { useState } from "react";

import type { AttachmentView } from "@airdust/contracts";

import { openExternalLink } from "../lib/desktopHost.ts";
import { saveFile } from "../lib/fileTransfers.ts";
import { canShowWholePhoto, toFileUrl, toPhotoUrl } from "../lib/messageFiles.ts";
import { MailImageLightbox } from "./MailImageLightbox.tsx";

const TILE = { width: 150, height: 112 };
const ALONE = { width: 360, height: 260, unknownWidth: 240, unknownHeight: 180, leastHeight: 40 };

/** The room for a photo by itself, taken before it is here so nothing moves when it comes in. */
function measureAlone({ width = 0, height = 0 }: AttachmentView) {
  if (width <= 0 || height <= 0) return { width: ALONE.unknownWidth, height: ALONE.unknownHeight };
  const scale = Math.min(1, ALONE.width / width, ALONE.height / height);
  return { width: width * scale, height: Math.max(ALONE.leastHeight, height * scale) };
}

/** Rows of three, or four in a square. */
function countColumns(photoCount: number): number {
  return photoCount === 4 ? 2 : Math.min(3, photoCount);
}

async function saveOpenedPhoto(itemId: string, photo: AttachmentView): Promise<void> {
  const res = await saveFile({ itemId, partId: photo.id });
  if (!res.ok && res.isCancelled !== true) {
    toast(res.error ?? "Could not save this photo");
  }
}

/** The photos of a message side by side. Pressing one shows it large. */
export function PhotoGrid(props: {
  readonly itemId: string;
  readonly photos: ReadonlyArray<AttachmentView>;
  readonly onNotShown: (fileId: string) => void;
}) {
  const { itemId, photos } = props;
  const [openedId, setOpenedId] = useState<string>();
  const [wholeIds, setWholeIds] = useState<ReadonlySet<string>>(new Set());
  const opened = photos.find((photo) => photo.id === openedId);
  const [first] = photos;
  const isAlone = photos.length === 1 && first !== undefined;
  const tile = isAlone ? measureAlone(first) : TILE;
  const columns = countColumns(photos.length);

  const handleTileError = (photo: AttachmentView) => {
    if (!wholeIds.has(photo.id) && photo.hasPreview === true && canShowWholePhoto(photo)) {
      setWholeIds((ids) => new Set(ids).add(photo.id));
      return;
    }
    setWholeIds((ids) => {
      if (!ids.has(photo.id)) return ids;
      const next = new Set(ids);
      next.delete(photo.id);
      return next;
    });
    setOpenedId((current) => (current === photo.id ? undefined : current));
    props.onNotShown(photo.id);
  };

  return (
    <div
      className="grid w-fit max-w-full gap-1 overflow-hidden rounded-[14px]"
      style={{
        gridTemplateColumns: `repeat(${String(columns)}, minmax(0, ${String(tile.width)}px))`,
      }}
    >
      {photos.map((photo) => (
        <button
          key={photo.id}
          type="button"
          aria-label={`Open photo ${photo.name}`}
          onClick={() => setOpenedId(photo.id)}
          style={isAlone ? { aspectRatio: tile.width / tile.height } : { height: tile.height }}
          className="group/photo block cursor-pointer overflow-hidden bg-ink/6 focus-visible:outline-offset-[-2px]"
        >
          <img
            src={toFileUrl(itemId, photo.id, wholeIds.has(photo.id) ? "whole" : "preview")}
            alt=""
            loading="lazy"
            decoding="async"
            onError={() => handleTileError(photo)}
            className="h-full w-full object-cover transition-opacity duration-150 group-hover/photo:opacity-88"
          />
        </button>
      ))}
      {opened !== undefined && (
        <MailImageLightbox
          src={
            wholeIds.has(opened.id)
              ? toFileUrl(itemId, opened.id, "whole")
              : toPhotoUrl(itemId, opened)
          }
          att={opened}
          onSave={opened.isDownloaded ? () => void saveOpenedPhoto(itemId, opened) : undefined}
          onOpenExternal={
            !opened.isDownloaded && opened.webUrl !== undefined
              ? () => openExternalLink(opened.webUrl ?? "")
              : undefined
          }
          onClose={() => setOpenedId(undefined)}
        />
      )}
    </div>
  );
}
