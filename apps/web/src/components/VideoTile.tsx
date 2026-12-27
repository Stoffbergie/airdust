import { toast } from "@ui-sdk/react/toast";
import { ExternalLink, Play } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import type { AttachmentView } from "@airdust/contracts";

import { isDesktopHost } from "../lib/desktopHost.ts";
import { openFile, openLinkInstead, useFileTransfer } from "../lib/fileTransfers.ts";
import { toFileUrl } from "../lib/messageFiles.ts";
import { formatPlayTime, playAlone, requestPlay, stopPlaying } from "../lib/playingMedia.ts";
import { IconButton } from "./ui/icon-button.tsx";
import { SaveFileButton } from "./ui/save-file-button.tsx";

async function openVideoFile(itemId: string, video: AttachmentView): Promise<void> {
  const res = await openFile({ itemId, partId: video.id }, "open");
  if (openLinkInstead(video, res)) return;
  if (!res.ok && res.isCancelled !== true) {
    toast(res.error ?? "Could not open this video");
  }
}

function VideoFileActions(props: { readonly itemId: string; readonly video: AttachmentView }) {
  const { itemId, video } = props;
  const isDownloading = useFileTransfer({ itemId, partId: video.id })?.state === "running";
  if (!video.isDownloaded) return null;
  return (
    <div className="absolute top-2 right-2 flex items-center gap-0.5 rounded-[8px] bg-[var(--sheet-canvas)]/90 p-0.5 opacity-0 shadow-sm backdrop-blur-sm transition-opacity duration-150 group-focus-within/video:opacity-100 group-hover/video:opacity-100 [@media(hover:none)]:opacity-100">
      {isDesktopHost() && (
        <IconButton
          label={isDownloading ? "Wait for download to finish" : "Open in its app"}
          disabled={isDownloading}
          onClick={() => void openVideoFile(itemId, video)}
        >
          <ExternalLink size={15} strokeWidth={1.75} />
        </IconButton>
      )}
      <SaveFileButton itemId={itemId} file={video} />
    </div>
  );
}

/** A video in a message. It plays where it is, and nothing of it is read before that. */
export function VideoTile(props: {
  readonly itemId: string;
  readonly video: AttachmentView;
  readonly onNotShown: (fileId: string) => void;
}) {
  const { itemId, video } = props;
  const [isStarted, setIsStarted] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const playTokenRef = useRef<number | undefined>(undefined);
  const poster = video.hasPreview === true ? toFileUrl(itemId, video.id, "preview") : undefined;
  const frame = "block aspect-video w-full overflow-hidden rounded-[14px]";

  useEffect(() => {
    if (!isStarted) return;
    const element = videoRef.current;
    element?.focus();
    return () => stopPlaying(element);
  }, [isStarted]);

  return (
    <div className="group/video relative w-[320px] max-w-full">
      {isStarted ? (
        <video
          ref={videoRef}
          src={toFileUrl(itemId, video.id, "whole")}
          poster={poster}
          aria-label={video.name}
          controls
          autoPlay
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
          onClick={() => {
            playTokenRef.current = requestPlay();
            setIsStarted(true);
          }}
          className={`relative cursor-pointer bg-ink/8 ${frame}`}
        >
          {poster !== undefined && (
            <img
              src={poster}
              alt=""
              loading="lazy"
              decoding="async"
              className="h-full w-full object-cover"
            />
          )}
          <span className="absolute inset-0 m-auto flex h-[52px] w-[52px] items-center justify-center rounded-full bg-[var(--media-scrim)] text-[var(--media-ink)] backdrop-blur-[12px]">
            <Play size={20} strokeWidth={0} fill="currentColor" className="ml-0.5" />
          </span>
          {video.durationMs !== undefined && (
            <span className="absolute right-2.5 bottom-2.5 rounded-[6px] bg-[var(--media-scrim)] px-[7px] py-0.5 text-[12px] leading-4 text-[var(--media-ink)] tabular-nums">
              {formatPlayTime(video.durationMs)}
            </span>
          )}
        </button>
      )}
      <VideoFileActions itemId={itemId} video={video} />
    </div>
  );
}
