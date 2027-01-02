import { useEffect, useRef, useState } from "react";

import type { AttachmentView } from "@airdust/contracts";

import { useWasNearView } from "../../ui/behaviour/nearView.ts";
import { IconButton } from "../../ui/controls/icon-button.tsx";
import { SaveFileButton } from "../../ui/controls/save-file-button.tsx";
import { Icon } from "../../ui/icons/icon.tsx";
import { isDesktopHost } from "../../window/desktopHost.ts";
import {
  isOnlyInWindow,
  isReadFromThisMac,
  toPreviewUrl,
  toFileUrl,
} from "../chat/messages/messageFiles.ts";
import { handleFileResult } from "./fileFailures.ts";
import { openFile, useFileTransfer } from "./fileTransfers.ts";
import { formatPlayTime, playAlone, requestPlay, stopPlaying } from "./playingMedia.ts";
import { knownFacts, readVideoFacts, type VideoFacts } from "./videoFacts.ts";
import { VideoStill } from "./VideoStill.tsx";

const LONGEST_SIDE = 320;
/** Leaves room for the buttons of the player. */
const LEAST_SIDE = 180;

/** The room for a video in its own shape, or a wide one while that is not known. */
function measureTile({
  width = 0,
  height = 0,
}: {
  readonly width?: number | undefined;
  readonly height?: number | undefined;
}) {
  if (width <= 0 || height <= 0) return { width: LONGEST_SIDE, aspectRatio: "16 / 9" };
  const scale = LONGEST_SIDE / Math.max(width, height);
  const shown = [width, height].map((side) => Math.max(LEAST_SIDE, side * scale));
  return { width: shown[0], aspectRatio: shown.join(" / ") };
}

async function openVideoFile(itemId: string, video: AttachmentView): Promise<void> {
  const res = await openFile({ itemId, partId: video.id }, "open");
  handleFileResult({ itemId, file: video }, res, "Could not open this video");
}

function VideoFileActions(props: { readonly itemId: string; readonly video: AttachmentView }) {
  const { itemId, video } = props;
  const isDownloading = useFileTransfer({ itemId, partId: video.id })?.state === "running";
  if (!video.isDownloaded || isOnlyInWindow(itemId)) return null;
  return (
    <div className="absolute top-2 right-2 flex items-center gap-0.5 rounded-[8px] bg-[var(--sheet-canvas)]/90 p-0.5 opacity-0 shadow-sm backdrop-blur-sm transition-opacity duration-150 group-focus-within/video:opacity-100 group-hover/video:opacity-100 [@media(hover:none)]:opacity-100">
      {isDesktopHost() && (
        <IconButton
          label={isDownloading ? "Wait for download to finish" : "Open in its app"}
          disabled={isDownloading}
          onClick={() => void openVideoFile(itemId, video)}
        >
          <Icon name="open" size="small" />
        </IconButton>
      )}
      <SaveFileButton itemId={itemId} file={video} />
    </div>
  );
}

/** A video in a message. It plays where it is, and only its first picture is read before that. */
export function VideoTile(props: {
  readonly itemId: string;
  readonly video: AttachmentView;
  readonly onNotShown: (fileId: string) => void;
}) {
  const { itemId, video } = props;
  const [isStarted, setIsStarted] = useState(false);
  const tileRef = useRef<HTMLDivElement>(null);
  const wasNearView = useWasNearView(tileRef);
  const videoRef = useRef<HTMLVideoElement>(null);
  const playTokenRef = useRef<number | undefined>(undefined);
  const poster = video.hasPreview === true ? toPreviewUrl(itemId, video) : undefined;
  const hasStill = poster === undefined || isReadFromThisMac(itemId);
  const whole = toFileUrl(itemId, video.id, "whole");
  const [facts, setFacts] = useState(() => knownFacts.get(whole));
  const durationMs = video.durationMs ?? facts?.durationMs;
  const isShapeKnown = video.width !== undefined && video.height !== undefined;
  const { width, aspectRatio } = measureTile(isShapeKnown ? video : (facts ?? {}));
  const frame = "block h-full w-full overflow-hidden rounded-[14px]";

  const keepFacts = (read: VideoFacts) => {
    knownFacts.set(whole, read);
    setFacts(read);
  };

  useEffect(() => {
    if (!isStarted) return;
    const element = videoRef.current;
    element?.focus();
    return () => stopPlaying(element);
  }, [isStarted]);

  return (
    <div ref={tileRef} style={{ width, aspectRatio }} className="group/video relative max-w-full">
      {isStarted ? (
        <video
          ref={videoRef}
          src={whole}
          poster={poster}
          aria-label={video.name}
          controls
          autoPlay
          onLoadedMetadata={({ currentTarget }) => keepFacts(readVideoFacts(currentTarget))}
          onPlay={(event) => {
            const token = playTokenRef.current;
            playTokenRef.current = undefined;
            playAlone(event.currentTarget, token);
          }}
          onError={() => props.onNotShown(video.id)}
          className={`${frame} bg-black`}
        />
      ) : (
        <button
          type="button"
          aria-label={`Play ${video.name}`}
          title={video.name}
          onClick={() => {
            playTokenRef.current = requestPlay();
            setIsStarted(true);
          }}
          className={`relative cursor-pointer bg-ink/8 ${frame}`}
        >
          {poster !== undefined && (
            <img src={poster} alt="" loading="lazy" className="h-full w-full object-contain" />
          )}
          {hasStill && wasNearView && (
            <span className="absolute inset-0">
              <VideoStill
                src={whole}
                isWhole
                onFacts={keepFacts}
                onGiveUp={poster === undefined ? () => props.onNotShown(video.id) : undefined}
              />
            </span>
          )}
          <span className="absolute inset-0 m-auto flex h-[52px] w-[52px] items-center justify-center rounded-full bg-[var(--media-scrim)] text-[var(--media-ink)] backdrop-blur-[12px]">
            <Icon name="play" size="large" filled className="ml-0.5" />
          </span>
          {durationMs !== undefined && (
            <span className="absolute right-2.5 bottom-2.5 rounded-[6px] bg-[var(--media-scrim)] px-[7px] py-0.5 text-[12px] leading-4 text-[var(--media-ink)] tabular-nums">
              {formatPlayTime(durationMs)}
            </span>
          )}
        </button>
      )}
      <VideoFileActions itemId={itemId} video={video} />
    </div>
  );
}
