import type { CallQualityPreset, CallSnapshot } from "@teamdust/contracts";
import {
  ChevronUpIcon,
  Maximize2Icon,
  MessageSquareIcon,
  MicIcon,
  MicOffIcon,
  MonitorUpIcon,
  PhoneOffIcon,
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
    <div className="relative h-full w-full overflow-hidden rounded-2xl bg-[#181a1f] ring-1 ring-white/[0.08]">
      <video ref={ref} autoPlay playsInline className="h-full w-full object-cover" />
      {label ? (
        <span className="absolute bottom-3 left-3 rounded-lg bg-black/55 px-2.5 py-1 text-xs font-medium text-white/95 backdrop-blur-md">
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
    <div className="flex h-11 shrink-0 items-center justify-between gap-3 border-b border-white/10 bg-[#16181d] px-4 text-white">
      <button
        type="button"
        onClick={onExpand}
        className="flex min-w-0 items-center gap-2.5 text-left transition-opacity hover:opacity-90"
      >
        <span className="size-2 shrink-0 rounded-full bg-presence-available" />
        <span className="tabular shrink-0 text-xs font-medium text-white/75">
          {call.phase === "connected" ? elapsed : call.phase}
        </span>
        <span className="text-white/25">|</span>
        <span className="truncate text-label font-medium text-white">{call.title}</span>
        <span className="tabular hidden shrink-0 rounded-full bg-white/[0.08] px-2.5 py-0.5 text-[11px] text-white/70 sm:inline">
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
              ? "bg-[#ea4335]/20 text-[#f28b82] ring-1 ring-[#ea4335]/40"
              : "bg-white/[0.09] text-white hover:bg-white/[0.16]"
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
          className="inline-flex size-8 items-center justify-center rounded-full bg-white/[0.09] text-white transition-colors hover:bg-white/[0.16]"
        >
          <Maximize2Icon size={14} strokeWidth={2.2} />
        </button>
        <button
          type="button"
          onClick={onLeave}
          className="app-no-drag inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-full bg-[#dc352e] px-3.5 text-xs font-medium text-white transition-colors hover:bg-[#c52b25]"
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
  const [qualityMenuOpen, setQualityMenuOpen] = useState(false);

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
      className="relative flex min-w-0 flex-1 flex-col overflow-hidden bg-[#111316] text-white"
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
          <span className="tabular shrink-0 text-xs font-medium text-white/80">
            {call.phase === "connected" ? elapsed : call.phase}
          </span>
          <span className="text-white/25">|</span>
          <h1 className="truncate text-ui font-medium text-white/95">{call.title}</h1>
        </div>

        <div className="app-no-drag flex shrink-0 items-center gap-2">
          <span className="tabular hidden rounded-full bg-white/[0.07] px-3 py-1 text-[11px] font-medium text-white/75 ring-1 ring-white/[0.06] sm:inline-flex">
            {telemetryPill}
          </span>
          <span
            aria-label={`${call.participants.length} participants`}
            className="tabular inline-flex items-center gap-1.5 rounded-full bg-white/[0.07] px-2.5 py-1 text-xs font-medium text-white/85 ring-1 ring-white/[0.06]"
          >
            <UsersIcon size={13} strokeWidth={2.2} className="text-white/70" />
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
                  <MicOffIcon size={12} strokeWidth={2.3} className="text-[#f28b82]" />
                );
              } else if (speaking) {
                badgeIndicator = <span className="size-2 rounded-full bg-presence-available" />;
              }

              return (
                <div
                  key={participant.mri}
                  className={`relative flex aspect-[16/10] flex-col items-center justify-center gap-3 overflow-hidden rounded-2xl bg-[#1a1d23] px-5 py-6 transition-all ${
                    speaking
                      ? "ring-2 ring-presence-available/80 shadow-[0_0_24px_rgba(34,160,107,0.18)]"
                      : "ring-1 ring-white/[0.08]"
                  }`}
                >
                  <SenderAvatar
                    label={participant.displayName}
                    seed={participant.mri}
                    own={participant.isSelf}
                    size={36}
                    className="size-16 text-lg"
                  />

                  <div className="absolute bottom-3 left-3 flex items-center gap-2 rounded-lg bg-black/50 px-2.5 py-1 text-xs font-medium text-white/95 backdrop-blur-md">
                    {badgeIndicator}
                    <span>{displayLabel}</span>
                  </div>

                  <span className="absolute top-3 right-3 rounded-full bg-white/[0.06] px-2 py-0.5 text-[11px] text-white/60">
                    {participantStatus}
                  </span>
                </div>
              );
            })}
          </div>
        )}

        {localStream !== null ? (
          <div className="absolute right-6 bottom-24 w-56 overflow-hidden rounded-2xl bg-black shadow-2xl ring-1 ring-white/15">
            <video
              ref={localVideoRef}
              autoPlay
              muted
              playsInline
              className={`aspect-video w-full object-cover ${call.screenSharing ? "" : "scale-x-[-1]"}`}
            />
            <div className="absolute bottom-2 left-2.5 flex items-center gap-1.5 rounded-md bg-black/60 px-2 py-0.5 text-[11px] font-medium text-white/95 backdrop-blur-md">
              <span>{call.screenSharing ? "Your screen" : "You"}</span>
              <span className="text-white/55">·</span>
              <span className="text-white/75">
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
        <div className="pointer-events-auto relative flex items-center gap-2 rounded-full border border-white/[0.1] bg-[#1d2026]/92 px-3 py-2 shadow-[0_12px_40px_rgba(0,0,0,0.45)] backdrop-blur-xl">
          <button
            type="button"
            aria-label={call.muted ? "Unmute (M)" : "Mute (M)"}
            title={call.muted ? "Unmute (M)" : "Mute (M)"}
            onClick={onToggleMute}
            className={`inline-flex size-11 items-center justify-center rounded-full transition-colors ${
              call.muted
                ? "bg-[#ea4335]/20 text-[#f28b82] ring-1 ring-[#ea4335]/40 hover:bg-[#ea4335]/30"
                : "bg-white/[0.09] text-white hover:bg-white/[0.16]"
            }`}
          >
            {call.muted ? (
              <MicOffIcon size={18} strokeWidth={2.1} />
            ) : (
              <MicIcon size={18} strokeWidth={2.1} />
            )}
          </button>

          <div className="flex items-center rounded-full bg-white/[0.07] p-0.5 ring-1 ring-white/[0.06]">
            <button
              type="button"
              aria-label={call.cameraOn ? "Turn camera off (V)" : "Turn camera on (V)"}
              title={call.cameraOn ? "Turn camera off (V)" : "Turn camera on (V)"}
              onClick={onToggleCamera}
              className={`inline-flex size-10 items-center justify-center rounded-full transition-colors ${
                call.cameraOn
                  ? "bg-white/[0.12] text-white hover:bg-white/[0.18]"
                  : "bg-[#ea4335]/20 text-[#f28b82] hover:bg-[#ea4335]/30"
              }`}
            >
              {call.cameraOn ? (
                <VideoIcon size={18} strokeWidth={2.1} />
              ) : (
                <VideoOffIcon size={18} strokeWidth={2.1} />
              )}
            </button>
            <button
              type="button"
              aria-label="Bandwidth and quality preset"
              aria-expanded={qualityMenuOpen}
              title="Bandwidth and quality"
              onClick={() => setQualityMenuOpen((open) => !open)}
              className="inline-flex h-10 items-center gap-1 rounded-full px-2.5 text-xs font-medium text-white/85 transition-colors hover:bg-white/[0.1] hover:text-white"
            >
              <SlidersHorizontalIcon size={13} strokeWidth={2.1} className="text-white/65" />
              <span>{CALL_QUALITY_PRESETS[call.qualityPreset].shortLabel}</span>
              <ChevronUpIcon
                size={13}
                strokeWidth={2.2}
                className={`text-white/60 transition-transform ${qualityMenuOpen ? "rotate-180" : ""}`}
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
                ? "bg-[#8ab4f8] text-[#111316] hover:bg-[#aecbfa]"
                : "bg-white/[0.09] text-white hover:bg-white/[0.16]"
            }`}
          >
            <MonitorUpIcon size={18} strokeWidth={2.1} />
          </button>

          <button
            type="button"
            aria-label="Minimize to chat bar"
            title="Chat while in call"
            onClick={onMinimize}
            className="inline-flex size-11 items-center justify-center rounded-full bg-white/[0.09] text-white transition-colors hover:bg-white/[0.16]"
          >
            <MessageSquareIcon size={17} strokeWidth={2.1} />
          </button>

          <div className="mx-1 h-6 w-px bg-white/10" />

          <button
            type="button"
            aria-label="Leave call"
            title="Leave call"
            onClick={onLeave}
            className="app-no-drag inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-full bg-[#dc352e] px-5 text-sm font-medium text-white transition-colors hover:bg-[#c52b25]"
          >
            <PhoneOffIcon size={17} strokeWidth={2.2} />
            Leave
          </button>

          {qualityMenuOpen ? (
            <div
              role="menu"
              aria-label="Call quality presets"
              className="absolute bottom-16 left-1/2 w-64 -translate-x-1/2 rounded-2xl border border-white/10 bg-[#1d2026]/98 p-2 shadow-2xl backdrop-blur-xl"
            >
              <p className="px-2.5 pt-1 pb-1.5 text-[11px] font-medium uppercase tracking-wide text-white/50">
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
                          ? "bg-white/[0.12] font-medium text-white"
                          : "text-white/75 hover:bg-white/[0.06] hover:text-white"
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
