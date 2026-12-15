import type { CallQualityPreset, CallSnapshot } from "@teamdust/contracts";
import {
  Maximize2Icon,
  MicIcon,
  MicOffIcon,
  Minimize2Icon,
  MonitorUpIcon,
  PhoneOffIcon,
  VideoIcon,
  VideoOffIcon,
} from "lucide-react";
import { useEffect, useRef } from "react";

import {
  CALL_QUALITY_PRESETS,
  type CallMediaStats,
  type RemoteMediaTrack,
} from "../calling/WebRtcCallEngine.ts";
import { useNowMillis } from "../lib/useNow.ts";
import { SenderAvatar } from "./SenderAvatar.tsx";
import { Button } from "./ui/button.tsx";
import { IconButton } from "./ui/icon-button.tsx";

const PRESET_ORDER: ReadonlyArray<CallQualityPreset> = ["audio", "eco", "balanced", "crisp"];

function formatElapsed(startedAt: string, nowMillis: number): string {
  const startedMs = Date.parse(startedAt);
  if (!Number.isFinite(startedMs)) return "00:00";
  const totalSec = Math.max(0, Math.floor((nowMillis - startedMs) / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function RemoteVideoTile({ track }: { readonly track: RemoteMediaTrack }) {
  const ref = useRef<HTMLVideoElement | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (el !== null) el.srcObject = track.stream;
  }, [track.stream]);
  return (
    <video
      ref={ref}
      autoPlay
      playsInline
      className="h-full w-full rounded-row bg-black/40 object-cover"
    />
  );
}

function RemoteAudioSink({ track }: { readonly track: RemoteMediaTrack }) {
  const ref = useRef<HTMLAudioElement | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (el !== null) el.srcObject = track.stream;
  }, [track.stream]);
  return <audio ref={ref} autoPlay playsInline />;
}

export function CallAudioSinks({
  remoteTracks,
}: {
  readonly remoteTracks: ReadonlyArray<RemoteMediaTrack>;
}) {
  const remoteAudios = remoteTracks.filter((track) => track.kind === "audio");
  return (
    <>
      {remoteAudios.map((track) => (
        <RemoteAudioSink key={track.id} track={track} />
      ))}
    </>
  );
}

interface CallMiniBarProps {
  readonly call: CallSnapshot;
  readonly stats: CallMediaStats;
  readonly onExpand: () => void;
  readonly onToggleMute: () => void;
  readonly onLeave: () => void;
}

export function CallMiniBar({ call, stats, onExpand, onToggleMute, onLeave }: CallMiniBarProps) {
  const nowMillis = useNowMillis();
  const elapsed = formatElapsed(call.connectedAt ?? call.startedAt, nowMillis);
  const codecTag = call.audioOnly ? "Audio" : (stats.videoCodec ?? "H264");

  return (
    <div className="flex h-10 shrink-0 items-center justify-between gap-3 border-b border-hairline bg-soft px-4">
      <button
        type="button"
        onClick={onExpand}
        className="flex min-w-0 items-center gap-2.5 text-left"
      >
        <span className="size-2 shrink-0 rounded-full bg-presence-available" />
        <span className="truncate text-label font-medium text-fg">{call.title}</span>
        <span className="tabular shrink-0 text-row-meta text-secondary">
          {call.phase === "connected" ? elapsed : call.phase}
        </span>
        <span className="tabular hidden shrink-0 rounded-full bg-chip px-2 py-0.5 text-row-meta text-secondary sm:inline">
          {codecTag}
          {stats.rttMs !== null ? ` · ${stats.rttMs} ms` : ""}
        </span>
      </button>

      <div className="flex shrink-0 items-center gap-1.5">
        <IconButton
          label={call.muted ? "Unmute (M)" : "Mute (M)"}
          size="header"
          active={call.muted}
          onClick={onToggleMute}
        >
          {call.muted ? (
            <MicOffIcon size={15} strokeWidth={2.2} />
          ) : (
            <MicIcon size={15} strokeWidth={2.2} />
          )}
        </IconButton>
        <IconButton label="Show call stage" size="header" onClick={onExpand}>
          <Maximize2Icon size={14} strokeWidth={2.2} />
        </IconButton>
        <button
          type="button"
          onClick={onLeave}
          className="app-no-drag inline-flex h-7 shrink-0 items-center justify-center gap-1.5 rounded-button bg-danger px-2.5 text-row-meta font-medium text-white transition-opacity hover:opacity-90"
        >
          <PhoneOffIcon size={13} strokeWidth={2.2} />
          Leave
        </button>
      </div>
    </div>
  );
}

interface CallStageProps {
  readonly call: CallSnapshot;
  readonly localStream: MediaStream | null;
  readonly remoteTracks: ReadonlyArray<RemoteMediaTrack>;
  readonly stats: CallMediaStats;
  readonly onMinimize: () => void;
  readonly onToggleMute: () => void;
  readonly onToggleCamera: () => void;
  readonly onToggleScreenShare: () => void;
  readonly onSelectPreset: (preset: CallQualityPreset) => void;
  readonly onLeave: () => void;
}

export function CallStage({
  call,
  localStream,
  remoteTracks,
  stats,
  onMinimize,
  onToggleMute,
  onToggleCamera,
  onToggleScreenShare,
  onSelectPreset,
  onLeave,
}: CallStageProps) {
  const nowMillis = useNowMillis();
  const localVideoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    const el = localVideoRef.current;
    if (el !== null) el.srcObject = localStream;
  }, [localStream]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (
        target !== null &&
        (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)
      ) {
        return;
      }
      const key = event.key.toLowerCase();
      if (key === "m") {
        event.preventDefault();
        onToggleMute();
      } else if (key === "v") {
        event.preventDefault();
        onToggleCamera();
      } else if (key === "s") {
        event.preventDefault();
        onToggleScreenShare();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onToggleCamera, onToggleMute, onToggleScreenShare]);

  const remoteVideos = remoteTracks.filter((track) => track.kind === "video");
  const elapsed = formatElapsed(call.connectedAt ?? call.startedAt, nowMillis);
  const totalKbps = stats.sendKbps + stats.recvKbps;

  let statusPill = call.audioOnly ? "Audio only" : (stats.videoCodec ?? "WebRTC H264");
  if (stats.rttMs !== null) statusPill += ` · ${stats.rttMs} ms`;
  if (totalKbps > 0) statusPill += ` · ${totalKbps} kbps`;

  return (
    <section className="reader-ground relative flex min-w-0 flex-1 flex-col overflow-hidden">
      <header className="app-drag flex h-topline shrink-0 items-center justify-between gap-3 border-b border-hairline px-actions pt-topline-pad">
        <div className="flex min-w-0 items-center gap-2.5">
          <span
            className={`size-2 shrink-0 rounded-full ${
              call.phase === "connected" ? "bg-presence-available" : "bg-amber"
            }`}
          />
          <h1 className="truncate text-ui font-medium text-fg">{call.title}</h1>
          <span className="tabular shrink-0 text-meta text-secondary">
            {call.phase === "connected" ? elapsed : call.phase}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <span className="tabular rounded-full bg-soft px-2.5 py-1 text-row-meta text-secondary">
            {statusPill}
          </span>
          <IconButton label="Minimize to chat bar" size="header" onClick={onMinimize}>
            <Minimize2Icon size={15} strokeWidth={2.2} />
          </IconButton>
        </div>
      </header>

      <div className="relative flex min-h-0 flex-1 flex-col items-center justify-center p-6">
        {remoteVideos.length > 0 ? (
          <div
            className={`grid h-full w-full max-w-5xl gap-3 ${
              remoteVideos.length === 1 ? "grid-cols-1" : "grid-cols-2"
            }`}
          >
            {remoteVideos.map((track) => (
              <div
                key={track.id}
                className="relative overflow-hidden rounded-row border border-hairline bg-ground"
              >
                <RemoteVideoTile track={track} />
              </div>
            ))}
          </div>
        ) : (
          <div className="grid w-full max-w-3xl grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3">
            {call.participants.map((participant) => {
              const speaking =
                participant.isSpeaking ||
                (call.dominantSpeakerMri !== null &&
                  participant.mri.toLowerCase() === call.dominantSpeakerMri.toLowerCase());
              let participantStatus = "Listening";
              if (participant.muted) participantStatus = "Muted";
              else if (speaking) participantStatus = "Speaking";
              return (
                <div
                  key={participant.mri}
                  className={`flex flex-col items-center justify-center gap-2.5 rounded-row border bg-soft px-4 py-8 transition-colors ${
                    speaking
                      ? "border-presence-available ring-1 ring-presence-available/40"
                      : "border-hairline"
                  }`}
                >
                  <SenderAvatar
                    label={participant.displayName}
                    seed={participant.mri}
                    own={participant.isSelf}
                    size={36}
                    className="size-12 text-sm"
                  />
                  <div className="text-center">
                    <p className="text-ui font-medium text-fg">
                      {participant.displayName}
                      {participant.isSelf && participant.displayName.toLowerCase() !== "you"
                        ? " (You)"
                        : ""}
                    </p>
                    <p className="mt-0.5 text-row-meta text-secondary">{participantStatus}</p>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {localStream !== null ? (
          <div className="absolute right-6 bottom-6 w-48 overflow-hidden rounded-row border border-hairline-strong bg-black/70 shadow-popover">
            <video
              ref={localVideoRef}
              autoPlay
              muted
              playsInline
              className={`aspect-video w-full object-cover ${call.screenSharing ? "" : "scale-x-[-1]"}`}
            />
            <span className="absolute bottom-1.5 left-2 rounded bg-black/60 px-1.5 py-0.5 text-[11px] text-white">
              {call.screenSharing ? "Your screen" : "You"}
            </span>
          </div>
        ) : null}
      </div>

      <footer className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-hairline bg-ground/80 px-6 py-3.5">
        <div className="flex items-center gap-1">
          {PRESET_ORDER.map((preset) => {
            const active = call.qualityPreset === preset;
            return (
              <button
                key={preset}
                type="button"
                aria-pressed={active}
                onClick={() => onSelectPreset(preset)}
                className={`flex h-7 items-center rounded-full px-2.5 text-row-meta transition-colors ${
                  active
                    ? "bg-popover-chosen font-medium text-fg ring-1 ring-inset ring-pill-border"
                    : "bg-soft text-secondary hover:text-fg"
                }`}
              >
                {CALL_QUALITY_PRESETS[preset].shortLabel}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2">
          <Button
            tone={call.muted ? "main" : "soft"}
            onClick={onToggleMute}
            className="h-9 px-3.5 text-label"
          >
            {call.muted ? (
              <MicOffIcon size={15} strokeWidth={2.2} />
            ) : (
              <MicIcon size={15} strokeWidth={2.2} />
            )}
            {call.muted ? "Unmute" : "Mute"}
          </Button>
          <Button
            tone={call.cameraOn ? "main" : "soft"}
            onClick={onToggleCamera}
            className="h-9 px-3.5 text-label"
          >
            {call.cameraOn ? (
              <VideoIcon size={15} strokeWidth={2.2} />
            ) : (
              <VideoOffIcon size={15} strokeWidth={2.2} />
            )}
            Camera
          </Button>
          <Button
            tone={call.screenSharing ? "main" : "soft"}
            onClick={onToggleScreenShare}
            className="h-9 px-3.5 text-label"
          >
            <MonitorUpIcon size={15} strokeWidth={2.2} />
            {call.screenSharing ? "Stop share" : "Share"}
          </Button>
          <button
            type="button"
            onClick={onLeave}
            className="app-no-drag inline-flex h-9 shrink-0 items-center justify-center gap-2 rounded-button bg-danger px-4 text-label font-medium text-white transition-opacity hover:opacity-90"
          >
            <PhoneOffIcon size={15} strokeWidth={2.2} />
            Leave
          </button>
        </div>
      </footer>
    </section>
  );
}
