import type { CallQualityPreset, CallSnapshot } from "@teamdust/contracts";
import {
  ChevronUpIcon,
  Maximize2Icon,
  MessageSquareIcon,
  MicIcon,
  MicOffIcon,
  MonitorUpIcon,
  PhoneOffIcon,
  PictureInPicture2Icon,
  SlidersHorizontalIcon,
  UsersIcon,
  VideoIcon,
  VideoOffIcon,
} from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";

import {
  CALL_QUALITY_PRESETS,
  type CallMediaStats,
  type RemoteMediaTrack,
} from "../calling/WebRtcCallEngine.ts";
import { useNowMillis } from "../lib/useNow.ts";
import { SenderAvatar } from "./SenderAvatar.tsx";
import { MARKER_ICON, SMALL_ICON } from "./ui/icons.tsx";

const PRESET_ORDER: ReadonlyArray<CallQualityPreset> = ["audio", "eco", "balanced", "crisp"];

function formatElapsed(startedAt: string, nowMillis: number): string {
  const startedMs = Date.parse(startedAt);
  if (!Number.isFinite(startedMs)) return "00:00";
  const totalSec = Math.max(0, Math.floor((nowMillis - startedMs) / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function RemoteVideoTile({
  track,
  label,
}: {
  readonly track: RemoteMediaTrack;
  readonly label?: string;
}) {
  const ref = useRef<HTMLVideoElement | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (el !== null) el.srcObject = track.stream;
  }, [track.stream]);
  return (
    <div className="relative h-full w-full overflow-hidden rounded-2xl bg-stage-surface ring-1 ring-stage-border-soft">
      <video ref={ref} autoPlay playsInline className="h-full w-full object-cover" />
      {label ? (
        <span className="absolute bottom-3 left-3 rounded-lg bg-stage-scrim px-2.5 py-1 text-xs font-medium text-stage-ink backdrop-blur-md">
          {label}
        </span>
      ) : null}
    </div>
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
  const codecTag = call.audioOnly ? "Audio" : (stats.videoCodec ?? "H.264");

  return (
    <div className="flex h-11 shrink-0 items-center justify-between gap-3 border-b border-stage-border bg-stage-bar px-4 text-stage-ink">
      <button
        type="button"
        onClick={onExpand}
        className="flex min-w-0 items-center gap-2.5 text-left transition-opacity hover:opacity-90"
      >
        <span className="size-2 shrink-0 rounded-full bg-presence-available" />
        <span className="tabular shrink-0 text-xs font-medium text-stage-ink-muted">
          {call.phase === "connected" ? elapsed : call.phase}
        </span>
        <span className="text-stage-ink-faint">|</span>
        <span className="truncate text-label font-medium text-stage-ink">{call.title}</span>
        <span className="tabular hidden shrink-0 rounded-full bg-stage-pill px-2.5 py-0.5 text-[11px] text-stage-ink-muted sm:inline">
          {codecTag}
          {stats.rttMs !== null ? ` · ${stats.rttMs} ms` : ""}
        </span>
      </button>

      <div className="flex shrink-0 items-center gap-2">
        <button
          type="button"
          aria-label={call.muted ? "Unmute (M)" : "Mute (M)"}
          title={call.muted ? "Unmute (M)" : "Mute (M)"}
          onClick={onToggleMute}
          className={`inline-flex size-8 items-center justify-center rounded-full transition-colors ${
            call.muted
              ? "bg-stage-muted-bg text-stage-muted-fg ring-1 ring-stage-muted-ring"
              : "bg-stage-control text-stage-ink hover:bg-stage-control-hover"
          }`}
        >
          {call.muted ? (
            <MicOffIcon size={15} strokeWidth={2.2} />
          ) : (
            <MicIcon size={15} strokeWidth={2.2} />
          )}
        </button>
        <button
          type="button"
          aria-label="Show call stage"
          title="Return to call"
          onClick={onExpand}
          className="inline-flex size-8 items-center justify-center rounded-full bg-stage-control text-stage-ink transition-colors hover:bg-stage-control-hover"
        >
          <Maximize2Icon {...SMALL_ICON} />
        </button>
        <button
          type="button"
          onClick={onLeave}
          className="app-no-drag inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-full bg-stage-leave px-3.5 text-xs font-medium text-stage-ink transition-colors hover:bg-stage-leave-hover"
        >
          <PhoneOffIcon {...MARKER_ICON} />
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
  const stageRef = useRef<HTMLElement | null>(null);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const [qualityMenuOpen, setQualityMenuOpen] = useState(false);
  const [pipActive, setPipActive] = useState(false);

  useEffect(() => {
    const el = localVideoRef.current;
    if (el !== null) el.srcObject = localStream;
  }, [localStream]);

  useEffect(() => {
    const onPipChange = () => {
      setPipActive(document.pictureInPictureElement !== null);
    };
    document.addEventListener("enterpictureinpicture", onPipChange, true);
    document.addEventListener("leavepictureinpicture", onPipChange, true);
    return () => {
      document.removeEventListener("enterpictureinpicture", onPipChange, true);
      document.removeEventListener("leavepictureinpicture", onPipChange, true);
    };
  }, []);

  const handleTogglePip = () => {
    if (document.pictureInPictureElement !== null) {
      void document.exitPictureInPicture().catch(() => {});
      return;
    }
    const videos = stageRef.current?.querySelectorAll("video");
    const targetVideo = videos?.[0] ?? localVideoRef.current;
    if (targetVideo && typeof targetVideo.requestPictureInPicture === "function") {
      void targetVideo.requestPictureInPicture().catch(() => {});
    }
  };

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
      } else if (key === "escape" && qualityMenuOpen) {
        setQualityMenuOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onToggleCamera, onToggleMute, onToggleScreenShare, qualityMenuOpen]);

  const remoteVideos = remoteTracks.filter((track) => track.kind === "video");
  const remotePeers = call.participants.filter((p) => !p.isSelf);
  const singleRemotePeerLabel =
    remoteVideos.length === 1 && remotePeers.length === 1
      ? (remotePeers[0]?.displayName ?? null)
      : null;
  const elapsed = formatElapsed(call.connectedAt ?? call.startedAt, nowMillis);
  const totalKbps = stats.sendKbps + stats.recvKbps;
  const pipAvailable =
    typeof document !== "undefined" &&
    Boolean(document.pictureInPictureEnabled) &&
    (remoteVideos.length > 0 || localStream !== null);

  let telemetryPill = call.audioOnly
    ? "Opus Audio"
    : `${stats.videoCodec ?? "H.264"} · ${CALL_QUALITY_PRESETS[call.qualityPreset].shortLabel}`;
  if (stats.rttMs !== null) telemetryPill += ` · ${stats.rttMs} ms`;
  if (totalKbps > 0) telemetryPill += ` · ${totalKbps} kbps`;

  const gridColsClass =
    call.participants.length <= 2
      ? "grid-cols-1 sm:grid-cols-2 max-w-4xl"
      : "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 max-w-5xl";

  return (
    <section
      ref={stageRef}
      className="relative flex min-w-0 flex-1 flex-col overflow-hidden bg-stage-ground text-stage-ink"
      onClick={() => {
        if (qualityMenuOpen) setQualityMenuOpen(false);
      }}
    >
      <header className="app-drag flex h-12 shrink-0 items-center justify-between gap-3 px-5">
        <div className="flex min-w-0 items-center gap-2.5">
          <span
            className={`size-2 shrink-0 rounded-full ${
              call.phase === "connected" ? "bg-presence-available" : "bg-amber"
            }`}
          />
          <span className="tabular shrink-0 text-xs font-medium text-stage-ink-muted">
            {call.phase === "connected" ? elapsed : call.phase}
          </span>
          <span className="text-stage-ink-faint">|</span>
          <h1 className="truncate text-ui font-medium text-stage-ink">{call.title}</h1>
        </div>

        <div className="app-no-drag flex shrink-0 items-center gap-2">
          <span className="tabular hidden rounded-full bg-stage-pill px-3 py-1 text-[11px] font-medium text-stage-ink-muted ring-1 ring-stage-border-soft sm:inline-flex">
            {telemetryPill}
          </span>
          <span
            aria-label={`${call.participants.length} participants`}
            className="tabular inline-flex items-center gap-1.5 rounded-full bg-stage-pill px-2.5 py-1 text-xs font-medium text-stage-ink ring-1 ring-stage-border-soft"
          >
            <UsersIcon {...MARKER_ICON} className="text-stage-ink-muted" />
            {call.participants.length}
          </span>
        </div>
      </header>

      <div className="relative flex min-h-0 flex-1 items-center justify-center px-5 pt-2 pb-24">
        {remoteVideos.length > 0 ? (
          <div
            className={`grid h-full w-full max-w-6xl gap-3 ${
              remoteVideos.length === 1 ? "grid-cols-1" : "grid-cols-2"
            }`}
          >
            {remoteVideos.map((track, idx) => (
              <RemoteVideoTile
                key={track.id}
                track={track}
                label={singleRemotePeerLabel ?? `Participant ${idx + 1}`}
              />
            ))}
          </div>
        ) : (
          <div className={`grid w-full gap-3.5 ${gridColsClass}`}>
            {call.participants.map((participant) => {
              const speaking =
                participant.isSpeaking ||
                (call.dominantSpeakerMri !== null &&
                  participant.mri.toLowerCase() === call.dominantSpeakerMri.toLowerCase());
              let participantStatus = "Listening";
              if (participant.muted) participantStatus = "Muted";
              else if (speaking) participantStatus = "Speaking";
              const displayLabel =
                participant.isSelf && participant.displayName.toLowerCase() !== "you"
                  ? `${participant.displayName} (You)`
                  : participant.displayName;

              let badgeIndicator: ReactNode = null;
              if (participant.muted) {
                badgeIndicator = (
                  <MicOffIcon size={12} strokeWidth={2.2} className="text-stage-muted-fg" />
                );
              } else if (speaking) {
                badgeIndicator = <span className="size-2 rounded-full bg-presence-available" />;
              }

              return (
                <div
                  key={participant.mri}
                  className={`relative flex aspect-[16/10] flex-col items-center justify-center gap-3 overflow-hidden rounded-2xl bg-stage-tile px-5 py-6 transition-all ${
                    speaking ? "ring-2 ring-presence-available/80" : "ring-1 ring-stage-border-soft"
                  }`}
                >
                  <SenderAvatar
                    label={participant.displayName}
                    seed={participant.mri}
                    own={participant.isSelf}
                    size={36}
                    className="size-16 text-lg"
                  />

                  <div className="absolute bottom-3 left-3 flex items-center gap-2 rounded-lg bg-stage-scrim px-2.5 py-1 text-xs font-medium text-stage-ink backdrop-blur-md">
                    {badgeIndicator}
                    <span>{displayLabel}</span>
                  </div>

                  <span className="absolute top-3 right-3 rounded-full bg-stage-pill px-2 py-0.5 text-[11px] text-stage-ink-subtle">
                    {participantStatus}
                  </span>
                </div>
              );
            })}
          </div>
        )}

        {localStream !== null ? (
          <div className="absolute right-6 bottom-24 w-56 overflow-hidden rounded-2xl bg-stage-well shadow-panel ring-1 ring-stage-border">
            <video
              ref={localVideoRef}
              autoPlay
              muted
              playsInline
              className={`aspect-video w-full object-cover ${call.screenSharing ? "" : "scale-x-[-1]"}`}
            />
            <div className="absolute bottom-2 left-2.5 flex items-center gap-1.5 rounded-md bg-stage-scrim px-2 py-0.5 text-[11px] font-medium text-stage-ink backdrop-blur-md">
              <span>{call.screenSharing ? "Your screen" : "You"}</span>
              <span className="text-stage-ink-faint">·</span>
              <span className="text-stage-ink-muted">
                {CALL_QUALITY_PRESETS[call.qualityPreset].shortLabel}
              </span>
            </div>
          </div>
        ) : null}
      </div>

      <footer
        className="pointer-events-none absolute inset-x-0 bottom-5 flex justify-center px-4"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="pointer-events-auto relative flex items-center gap-2 rounded-full border border-stage-border bg-stage-dock/92 px-3 py-2 shadow-panel backdrop-blur-xl">
          <button
            type="button"
            aria-label={call.muted ? "Unmute (M)" : "Mute (M)"}
            title={call.muted ? "Unmute (M)" : "Mute (M)"}
            onClick={onToggleMute}
            className={`inline-flex size-11 items-center justify-center rounded-full transition-colors ${
              call.muted
                ? "bg-stage-muted-bg text-stage-muted-fg ring-1 ring-stage-muted-ring hover:bg-stage-muted-bg-hover"
                : "bg-stage-control text-stage-ink hover:bg-stage-control-hover"
            }`}
          >
            {call.muted ? (
              <MicOffIcon size={18} strokeWidth={2.2} />
            ) : (
              <MicIcon size={18} strokeWidth={2.2} />
            )}
          </button>

          <div className="flex items-center rounded-full bg-stage-pill p-0.5 ring-1 ring-stage-border-soft">
            <button
              type="button"
              aria-label={call.cameraOn ? "Turn camera off (V)" : "Turn camera on (V)"}
              title={call.cameraOn ? "Turn camera off (V)" : "Turn camera on (V)"}
              onClick={onToggleCamera}
              className={`inline-flex size-10 items-center justify-center rounded-full transition-colors ${
                call.cameraOn
                  ? "bg-stage-control-active text-stage-ink hover:bg-stage-control-hover"
                  : "bg-stage-muted-bg text-stage-muted-fg hover:bg-stage-muted-bg-hover"
              }`}
            >
              {call.cameraOn ? (
                <VideoIcon size={18} strokeWidth={2.2} />
              ) : (
                <VideoOffIcon size={18} strokeWidth={2.2} />
              )}
            </button>
            <button
              type="button"
              aria-label="Bandwidth and quality preset"
              aria-expanded={qualityMenuOpen}
              title="Bandwidth and quality"
              onClick={() => setQualityMenuOpen((open) => !open)}
              className="inline-flex h-10 items-center gap-1 rounded-full px-2.5 text-xs font-medium text-stage-ink transition-colors hover:bg-stage-control"
            >
              <SlidersHorizontalIcon {...MARKER_ICON} className="text-stage-ink-muted" />
              <span>{CALL_QUALITY_PRESETS[call.qualityPreset].shortLabel}</span>
              <ChevronUpIcon
                {...MARKER_ICON}
                className={`text-stage-ink-subtle transition-transform ${qualityMenuOpen ? "rotate-180" : ""}`}
              />
            </button>
          </div>

          <button
            type="button"
            aria-label={call.screenSharing ? "Stop sharing screen (S)" : "Share screen (S)"}
            title={call.screenSharing ? "Stop sharing screen (S)" : "Share screen (S)"}
            onClick={onToggleScreenShare}
            className={`inline-flex size-11 items-center justify-center rounded-full transition-colors ${
              call.screenSharing
                ? "bg-stage-share-bg text-stage-accent-fg hover:bg-stage-share-hover"
                : "bg-stage-control text-stage-ink hover:bg-stage-control-hover"
            }`}
          >
            <MonitorUpIcon size={18} strokeWidth={2.2} />
          </button>

          {pipAvailable ? (
            <button
              type="button"
              aria-label={pipActive ? "Exit picture-in-picture" : "Pop out picture-in-picture"}
              aria-pressed={pipActive}
              title={pipActive ? "Exit picture-in-picture" : "Picture-in-picture"}
              onClick={handleTogglePip}
              className={`inline-flex size-11 items-center justify-center rounded-full transition-colors ${
                pipActive
                  ? "bg-stage-share-bg text-stage-accent-fg hover:bg-stage-share-hover"
                  : "bg-stage-control text-stage-ink hover:bg-stage-control-hover"
              }`}
            >
              <PictureInPicture2Icon size={17} strokeWidth={2.2} />
            </button>
          ) : null}

          <button
            type="button"
            aria-label="Minimize to chat bar"
            title="Chat while in call"
            onClick={onMinimize}
            className="inline-flex size-11 items-center justify-center rounded-full bg-stage-control text-stage-ink transition-colors hover:bg-stage-control-hover"
          >
            <MessageSquareIcon size={17} strokeWidth={2.2} />
          </button>

          <div className="mx-1 h-6 w-px bg-stage-border" />

          <button
            type="button"
            aria-label="Leave call"
            title="Leave call"
            onClick={onLeave}
            className="app-no-drag inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-full bg-stage-leave px-5 text-sm font-medium text-stage-ink transition-colors hover:bg-stage-leave-hover"
          >
            <PhoneOffIcon size={17} strokeWidth={2.2} />
            Leave
          </button>

          {qualityMenuOpen ? (
            <div
              role="menu"
              aria-label="Call quality presets"
              className="absolute bottom-16 left-1/2 w-64 -translate-x-1/2 rounded-2xl border border-stage-border bg-stage-dock/98 p-2 shadow-popover backdrop-blur-xl"
            >
              <p className="px-2.5 pt-1 pb-1.5 text-[11px] font-medium uppercase tracking-wide text-stage-ink-subtle">
                Bandwidth & Hardware Video
              </p>
              <div className="flex flex-col gap-0.5">
                {PRESET_ORDER.map((preset) => {
                  const active = call.qualityPreset === preset;
                  return (
                    <button
                      key={preset}
                      type="button"
                      role="menuitemradio"
                      aria-checked={active}
                      aria-pressed={active}
                      onClick={() => {
                        onSelectPreset(preset);
                        setQualityMenuOpen(false);
                      }}
                      className={`flex items-center justify-between rounded-xl px-2.5 py-2 text-left text-xs transition-colors ${
                        active
                          ? "bg-stage-control-active font-medium text-stage-ink"
                          : "text-stage-ink-muted hover:bg-stage-pill hover:text-stage-ink"
                      }`}
                    >
                      <span>{CALL_QUALITY_PRESETS[preset].label}</span>
                      {active ? (
                        <span className="size-1.5 shrink-0 rounded-full bg-presence-available" />
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}
        </div>
      </footer>
    </section>
  );
}
