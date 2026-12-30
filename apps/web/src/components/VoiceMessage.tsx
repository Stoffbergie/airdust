import { ExternalLink, Pause, Play } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import type { AttachmentView } from "@airdust/contracts";

import { isDesktopHost } from "../lib/desktopHost.ts";
import { handleFileResult } from "../lib/fileFailures.ts";
import { openFile, useFileTransfer } from "../lib/fileTransfers.ts";
import { isReadFromThisMac, toFileUrl } from "../lib/messageFiles.ts";
import { formatPlayTime, playAlone, requestPlay, stopPlaying } from "../lib/playingMedia.ts";
import { useSoundLoudness } from "../lib/soundLoudness.ts";
import { IconButton } from "./ui/icon-button.tsx";
import { SaveFileButton } from "./ui/save-file-button.tsx";

const BAR_COUNT = 28;
const QUIET_BAR_PX = 4;
const LOUD_BAR_PX = 28;
const SPEEDS = [1, 1.5, 2];

/** How tall each bar is, from the loudest moment it stands for. All low when that is not known. */
function measureBars(waveform: ReadonlyArray<number> = []) {
  const loudest = Math.max(1, ...waveform);
  return Array.from({ length: BAR_COUNT }, (_, index) => {
    const start = Math.floor((index * waveform.length) / BAR_COUNT);
    const end = Math.max(start + 1, Math.floor(((index + 1) * waveform.length) / BAR_COUNT));
    const share = Math.max(0, ...waveform.slice(start, end)) / loudest;
    return { index, height: Math.round(QUIET_BAR_PX + share * (LOUD_BAR_PX - QUIET_BAR_PX)) };
  });
}

function VoiceBars(props: {
  readonly waveform: ReadonlyArray<number> | undefined;
  readonly atMs: number;
  readonly durationMs: number;
  readonly onSeek: (atMs: number) => void;
}) {
  const { atMs, durationMs } = props;
  const played = durationMs > 0 ? atMs / durationMs : 0;
  return (
    <span className="relative flex h-7 max-w-full shrink-0 items-center gap-[2.5px] overflow-hidden rounded-[4px] outline-offset-4 outline-[var(--focus-ring)] has-[:focus-visible]:outline-2">
      {measureBars(props.waveform).map(({ index, height }) => (
        <span
          key={index}
          className={`w-[3px] rounded-[2px] ${index / BAR_COUNT < played ? "bg-ink" : "bg-ink/32"}`}
          style={{ height }}
        />
      ))}
      <input
        type="range"
        aria-label="Place in the sound"
        aria-valuetext={formatPlayTime(atMs)}
        min={0}
        max={Math.max(1, Math.round(durationMs))}
        step={100}
        value={atMs}
        disabled={durationMs <= 0}
        onChange={(event) => props.onSeek(event.currentTarget.valueAsNumber)}
        className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
      />
    </span>
  );
}

function VoiceFileActions(props: { readonly itemId: string; readonly sound: AttachmentView }) {
  const { itemId, sound } = props;
  const isDownloading = useFileTransfer({ itemId, partId: sound.id })?.state === "running";
  if (!sound.isDownloaded) return null;
  return (
    <span className="flex items-center">
      {isDesktopHost() && (
        <IconButton
          label={isDownloading ? "Wait for download to finish" : "Open in its app"}
          disabled={isDownloading}
          onClick={() =>
            void openFile({ itemId, partId: sound.id }, "open").then((res) => {
              handleFileResult({ itemId, file: sound }, res, "Could not open this audio");
            })
          }
        >
          <ExternalLink size={15} strokeWidth={1.75} />
        </IconButton>
      )}
      <SaveFileButton itemId={itemId} file={sound} />
    </span>
  );
}

/** A voice message or other sound. */
export function VoiceMessage(props: {
  readonly itemId: string;
  readonly sound: AttachmentView;
  readonly onNotShown: (fileId: string) => void;
}) {
  const { itemId, sound } = props;
  const playerRef = useRef<HTMLDivElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const playTokenRef = useRef<number | undefined>(undefined);
  const [isPlaying, setIsPlaying] = useState(false);
  const [hasStarted, setHasStarted] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [atMs, setAtMs] = useState(0);
  const [foundMs, setFoundMs] = useState(0);
  const durationMs = sound.durationMs ?? foundMs;
  const url = toFileUrl(itemId, sound.id, "whole");
  const canRead = sound.isDownloaded && (isReadFromThisMac(itemId) || hasStarted);
  const waveform = useSoundLoudness({ url, known: sound.waveform, durationMs, canRead }, playerRef);

  useEffect(() => {
    const audio = audioRef.current;
    return () => stopPlaying(audio);
  }, []);

  const toggle = () => {
    const audio = audioRef.current;
    if (audio === null) return;
    if (!audio.paused) return audio.pause();
    playTokenRef.current = requestPlay();
    setHasStarted(true);
    audio.playbackRate = speed;
    audio.play().catch(() => undefined);
  };
  const seek = (toMs: number) => {
    if (audioRef.current !== null) audioRef.current.currentTime = toMs / 1000;
    setHasStarted(true);
    setAtMs(toMs);
  };
  const changeSpeed = () => {
    const next = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length] ?? 1;
    if (audioRef.current !== null) audioRef.current.playbackRate = next;
    setSpeed(next);
  };

  return (
    <div
      ref={playerRef}
      className="flex max-w-full flex-wrap items-center gap-x-3 gap-y-1.5 text-[13px] leading-5 text-ink-muted tabular-nums"
    >
      <audio
        ref={audioRef}
        src={url}
        preload="none"
        onPlay={(event) => {
          const token = playTokenRef.current;
          playTokenRef.current = undefined;
          playAlone(event.currentTarget, token);
          setIsPlaying(!event.currentTarget.paused);
        }}
        onPause={() => setIsPlaying(false)}
        onEnded={() => {
          setHasStarted(false);
          setAtMs(0);
        }}
        onTimeUpdate={(event) => setAtMs(event.currentTarget.currentTime * 1000)}
        onDurationChange={(event) => {
          const { duration } = event.currentTarget;
          if (Number.isFinite(duration)) setFoundMs(duration * 1000);
        }}
        onError={() => props.onNotShown(sound.id)}
      />
      <button
        type="button"
        aria-label={isPlaying ? `Pause ${sound.name}` : `Play ${sound.name}`}
        onClick={toggle}
        className="airdust-press flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full bg-accent text-accent-fg"
      >
        {isPlaying ? (
          <Pause size={15} strokeWidth={0} fill="currentColor" />
        ) : (
          <Play size={15} strokeWidth={0} fill="currentColor" className="ml-0.5" />
        )}
      </button>
      <VoiceBars waveform={waveform} atMs={atMs} durationMs={durationMs} onSeek={seek} />
      {durationMs > 0 && <span>{formatPlayTime(hasStarted || isPlaying ? atMs : durationMs)}</span>}
      <button
        type="button"
        aria-label={`Speed ${String(speed)} times`}
        title="Speed"
        onClick={changeSpeed}
        className="cursor-pointer rounded-[7px] px-[7px] py-[3px] text-[12px] leading-[18px] font-semibold hover:bg-ink/6"
      >
        {speed}×
      </button>
      <VoiceFileActions itemId={itemId} sound={sound} />
    </div>
  );
}
