import { useState } from "react";

import type { AttachmentView } from "@airdust/contracts";

import { isDesktopHost, openExternalLink } from "../../window/desktopHost.ts";
import {
  canShowWholePhoto,
  groupFiles,
  isOnlyInWindow,
  isStillComing,
  toFileUrl,
  toPhotoUrl,
  toPreviewUrl,
} from "../chat/messages/messageFiles.ts";
import { handleFileResult } from "./fileFailures.ts";
import { openFile, saveFile } from "./fileTransfers.ts";
import { MailImageLightbox } from "./MailImageLightbox.tsx";

const TILE = { width: 150, height: 112 };
const ALONE = { width: 360, height: 260, unknownWidth: 240, unknownHeight: 180, leastHeight: 40 };

interface PhotoSize {
  readonly width?: number | undefined;
  readonly height?: number | undefined;
}

/** The room for a photo by itself, taken before it is here when its size is known. */
function measureAlone({ width = 0, height = 0 }: PhotoSize) {
  if (width <= 0 || height <= 0) return { width: ALONE.unknownWidth, height: ALONE.unknownHeight };
  const scale = Math.min(1, ALONE.width / width, ALONE.height / height);
  return { width: width * scale, height: Math.max(ALONE.leastHeight, height * scale) };
}

/**
 * Names a photo by its place among all photos of the message. Storing a message may change the id,
 * the name and the size of its photos, but never their order.
 */
function toPhotoKey(photo: AttachmentView, files: ReadonlyArray<AttachmentView>): string {
  const place = groupFiles(files, new Set()).photo.indexOf(photo);
  return `photo ${String(place)}`;
}

/** Rows of three, or four in a square. */
function countColumns(photoCount: number): number {
  return photoCount === 4 ? 2 : Math.min(3, photoCount);
}

async function saveOpenedPhoto(itemId: string, photo: AttachmentView): Promise<void> {
  const res = await saveFile({ itemId, partId: photo.id });
  handleFileResult({ itemId, file: photo }, res, "Could not save this photo");
}

async function openOpenedPhoto(itemId: string, photo: AttachmentView): Promise<void> {
  const res = await openFile({ itemId, partId: photo.id }, "open");
  handleFileResult({ itemId, file: photo }, res, "Could not open this photo");
}

function buildPhotoOpenAction(itemId: string, opened: AttachmentView): (() => void) | undefined {
  if (isOnlyInWindow(itemId)) return undefined;
  if (opened.isDownloaded && isDesktopHost()) return () => void openOpenedPhoto(itemId, opened);
  if (!opened.isDownloaded && opened.webUrl !== undefined) {
    return () => openExternalLink(opened.webUrl ?? "");
  }
  return undefined;
}

const STILL_COMING = "Not downloaded yet";

/** Says why a photo is blurry. Waits a moment, as most photos are here before that. */
function StillComingLabel() {
  return (
    <span className="absolute bottom-2 left-2 max-w-[calc(100%-16px)] [animation:airdust-fade-in_300ms_ease-out_3s_both] truncate rounded-[6px] bg-[var(--media-scrim)] px-[7px] py-0.5 text-[12px] leading-4 text-[var(--media-ink)]">
      {STILL_COMING}
    </span>
  );
}

/** The photos of a message side by side. Pressing one shows it large. */
export function PhotoGrid(props: {
  readonly itemId: string;
  readonly photos: ReadonlyArray<AttachmentView>;
  /** All files of the message, also a photo that could not be shown. */
  readonly files: ReadonlyArray<AttachmentView>;
  readonly onNotShown: (fileId: string) => void;
}) {
  const { itemId, photos, files } = props;
  const [loadedSizes, setLoadedSizes] = useState<Readonly<Record<string, PhotoSize>>>({});
  const [openedId, setOpenedId] = useState<string>();
  const [wholeIds, setWholeIds] = useState<ReadonlySet<string>>(new Set());
  const opened = photos.find((photo) => photo.id === openedId);
  if (openedId !== undefined && opened === undefined) setOpenedId(undefined);
  const [first] = photos;
  const isAlone = photos.length === 1 && first !== undefined;
  const isSizeKnown = first?.width !== undefined && first.height !== undefined;
  const tile = isAlone
    ? measureAlone(isSizeKnown ? first : (loadedSizes[toPhotoKey(first, files)] ?? {}))
    : TILE;
  const columns = countColumns(photos.length);
  const canSave = opened?.isDownloaded === true && !isOnlyInWindow(itemId);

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
          key={toPhotoKey(photo, files)}
          type="button"
          aria-label={`Open photo ${photo.name}${isStillComing(photo) ? `, ${STILL_COMING}` : ""}`}
          onClick={() => setOpenedId(photo.id)}
          style={isAlone ? { aspectRatio: tile.width / tile.height } : { height: tile.height }}
          className="group/photo relative block cursor-pointer overflow-hidden bg-ink/6 focus-visible:outline-offset-[-2px]"
        >
          <img
            src={
              wholeIds.has(photo.id)
                ? toFileUrl(itemId, photo.id, "whole")
                : toPreviewUrl(itemId, photo)
            }
            alt=""
            loading="lazy"
            onLoad={({ currentTarget: { naturalWidth, naturalHeight } }) => {
              if (naturalWidth <= 0 || naturalHeight <= 0) return;
              setLoadedSizes((prev) => {
                const key = toPhotoKey(photo, files);
                const cur = prev[key];
                if (cur?.width === naturalWidth && cur.height === naturalHeight) return prev;
                return { ...prev, [key]: { width: naturalWidth, height: naturalHeight } };
              });
            }}
            onError={() => handleTileError(photo)}
            className="h-full w-full object-cover transition-opacity duration-150 group-hover/photo:opacity-88"
          />
          {isStillComing(photo) && <StillComingLabel />}
        </button>
      ))}
      {opened !== undefined && (
        <MailImageLightbox
          itemId={itemId}
          src={
            wholeIds.has(opened.id)
              ? toFileUrl(itemId, opened.id, "whole")
              : toPhotoUrl(itemId, opened)
          }
          previewSrc={opened.hasPreview === true ? toPreviewUrl(itemId, opened) : undefined}
          att={opened}
          onSave={canSave ? () => void saveOpenedPhoto(itemId, opened) : undefined}
          onOpenExternal={buildPhotoOpenAction(itemId, opened)}
          onClose={() => setOpenedId(undefined)}
        />
      )}
    </div>
  );
}
