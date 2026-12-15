import {
  ExternalLinkIcon,
  MicIcon,
  MicOffIcon,
  PhoneIcon,
  VideoIcon,
  VideoOffIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import type { CallQualityPreset } from "@teamdust/contracts";

import {
  type CallDeviceSelection,
  type CallMediaDevices,
  createMicLevelMonitor,
} from "../calling/callDevices.ts";
import { CALL_QUALITY_PRESETS } from "../calling/WebRtcCallEngine.ts";
import { openExternalLink } from "../lib/external.ts";
import { MARKER_ICON, SMALL_ICON } from "./ui/icons.tsx";

export interface CallLaunchTarget {
  readonly kind: "meeting" | "oneToOne";
  readonly title: string;
  readonly joinUrl?: string;
  readonly conversationId?: string;
  readonly peerMri?: string;
  readonly peerDisplayName?: string;
  readonly defaultAudioOnly?: boolean;
}

interface CallPreJoinModalProps {
  readonly target: CallLaunchTarget | null;
  readonly joining: boolean;
  readonly error: string | null;
  readonly devices: CallMediaDevices;
  readonly deviceSelection: CallDeviceSelection;
  readonly onChangeDevices: (next: CallDeviceSelection) => void;
  readonly onRefreshDevices: () => void;
  readonly onClose: () => void;
  readonly onJoin: (options: {
    readonly audioOnly: boolean;
    readonly qualityPreset: CallQualityPreset;
    readonly initialMuted: boolean;
  }) => Promise<void>;
}

const PRESET_ORDER: ReadonlyArray<CallQualityPreset> = ["audio", "eco", "balanced", "crisp"];
const METER_BAR_THRESHOLDS = [0.08, 0.2, 0.36, 0.56, 0.78];

export function CallPreJoinModal(props: CallPreJoinModalProps) {
  if (props.target === null) return null;
  const dialogKey = `${props.target.kind}:${props.target.joinUrl ?? props.target.peerMri ?? props.target.title}`;
  return <CallPreJoinDialog key={dialogKey} {...props} target={props.target} />;
}

function CallPreJoinDialog({
  target,
  joining,
  error,
  devices,
  deviceSelection,
  onChangeDevices,
  onRefreshDevices,
  onClose,
  onJoin,
}: Omit<CallPreJoinModalProps, "target"> & { readonly target: CallLaunchTarget }) {
  const [preset, setPreset] = useState<CallQualityPreset>(() =>
    target.defaultAudioOnly ? "audio" : "balanced",
  );
  const [joinMuted, setJoinMuted] = useState(false);
  const [previewStream, setPreviewStream] = useState<MediaStream | null>(null);
  const [micLevel, setMicLevel] = useState(0);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const stopMicMonitorRef = useRef<(() => void) | null>(null);
  const onRefreshDevicesRef = useRef(onRefreshDevices);

  useEffect(() => {
    onRefreshDevicesRef.current = onRefreshDevices;
  }, [onRefreshDevices]);

  const audioOnly = preset === "audio";

  useEffect(() => {
    if (audioOnly) return;

    let cancelled = false;
    let opened: MediaStream | null = null;
    if (typeof navigator !== "undefined" && navigator.mediaDevices?.getUserMedia) {
      const spec = CALL_QUALITY_PRESETS[preset];
      const baseVideo: MediaTrackConstraints = {
        width: { ideal: spec.width, max: spec.width },
        height: { ideal: spec.height, max: spec.height },
        frameRate: { ideal: spec.maxFramerate, max: spec.maxFramerate },
      };
      const requestedVideo: MediaTrackConstraints = deviceSelection.videoInputId
        ? { ...baseVideo, deviceId: { exact: deviceSelection.videoInputId } }
        : baseVideo;
      void navigator.mediaDevices
        .getUserMedia({ audio: false, video: requestedVideo })
        .catch(() =>
          deviceSelection.videoInputId
            ? navigator.mediaDevices.getUserMedia({ audio: false, video: baseVideo })
            : Promise.reject(new Error("Camera unavailable")),
        )
        .then((stream) => {
          if (cancelled) {
            for (const track of stream.getTracks()) track.stop();
            return;
          }
          opened = stream;
          setPreviewStream(stream);
          onRefreshDevicesRef.current();
        })
        .catch(() => {
          if (!cancelled) setPreviewStream(null);
        });
    }

    return () => {
      cancelled = true;
      if (opened !== null) {
        for (const track of opened.getTracks()) track.stop();
      }
      setPreviewStream(null);
    };
  }, [audioOnly, deviceSelection.videoInputId, preset]);

  useEffect(() => {
    let cancelled = false;
    const stopActiveMic = () => {
      stopMicMonitorRef.current?.();
      stopMicMonitorRef.current = null;
      if (micStreamRef.current !== null) {
        for (const track of micStreamRef.current.getTracks()) track.stop();
        micStreamRef.current = null;
      }
      setMicLevel(0);
    };

    if (joinMuted) {
      stopActiveMic();
      return stopActiveMic;
    }

    if (typeof navigator !== "undefined" && navigator.mediaDevices?.getUserMedia) {
      const baseAudio: MediaTrackConstraints = {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      };
      const requestedAudio: MediaTrackConstraints = deviceSelection.audioInputId
        ? { ...baseAudio, deviceId: { exact: deviceSelection.audioInputId } }
        : baseAudio;
      void navigator.mediaDevices
        .getUserMedia({ audio: requestedAudio, video: false })
        .catch(() =>
          deviceSelection.audioInputId
            ? navigator.mediaDevices.getUserMedia({ audio: baseAudio, video: false })
            : Promise.reject(new Error("Microphone unavailable")),
        )
        .then((stream) => {
          if (cancelled) {
            for (const track of stream.getTracks()) track.stop();
            return;
          }
          micStreamRef.current = stream;
          stopMicMonitorRef.current = createMicLevelMonitor(stream, (level) => {
            if (!cancelled) setMicLevel(level);
          });
          onRefreshDevicesRef.current();
        })
        .catch(() => {
          if (!cancelled) setMicLevel(0);
        });
    }

    return () => {
      cancelled = true;
      stopActiveMic();
    };
  }, [deviceSelection.audioInputId, joinMuted]);

  useEffect(() => {
    const el = videoRef.current;
    if (el === null) return;
    el.srcObject = audioOnly ? null : previewStream;
  }, [audioOnly, previewStream]);

  const stopPreviewAndJoin = async () => {
    stopMicMonitorRef.current?.();
    stopMicMonitorRef.current = null;
    if (micStreamRef.current !== null) {
      for (const track of micStreamRef.current.getTracks()) track.stop();
      micStreamRef.current = null;
    }
    if (previewStream !== null) {
      for (const track of previewStream.getTracks()) track.stop();
      setPreviewStream(null);
    }
    await onJoin({ audioOnly, qualityPreset: preset, initialMuted: joinMuted });
  };

  const hasDevices =
    devices.microphones.length > 0 || devices.speakers.length > 0 || devices.cameras.length > 0;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Join ${target.title}`}
      className="fixed inset-0 z-50 flex items-center justify-center bg-stage-backdrop p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg overflow-hidden rounded-3xl border border-stage-border bg-stage-surface p-5 text-stage-ink shadow-panel"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[11px] font-medium tracking-wider text-stage-ink-subtle uppercase">
              {target.kind === "meeting" ? "Teams Meeting" : "Direct Call"}
            </p>
            <h2 className="mt-0.5 truncate text-base font-semibold text-stage-ink">
              {target.title}
            </h2>
          </div>
          <button
            type="button"
            aria-label="Cancel"
            onClick={onClose}
            className="inline-flex size-8 items-center justify-center rounded-full bg-stage-control text-stage-ink-muted transition-colors hover:bg-stage-control-hover hover:text-stage-ink"
          >
            <XIcon size={15} strokeWidth={2.2} />
          </button>
        </div>

        <div className="relative mt-4 overflow-hidden rounded-2xl bg-stage-well ring-1 ring-stage-border-soft">
          {!audioOnly && previewStream !== null ? (
            <video
              ref={videoRef}
              autoPlay
              muted
              playsInline
              className="aspect-video w-full scale-x-[-1] object-cover"
            />
          ) : (
            <div className="flex aspect-video w-full flex-col items-center justify-center gap-2.5 text-stage-ink-muted">
              {audioOnly ? (
                <>
                  <span className="flex size-12 items-center justify-center rounded-full bg-stage-control">
                    {joinMuted ? (
                      <MicOffIcon size={20} strokeWidth={2.2} className="text-stage-muted-fg" />
                    ) : (
                      <MicIcon size={20} strokeWidth={2.2} className="text-stage-ink" />
                    )}
                  </span>
                  <span className="text-xs">Audio-only mode (~40 kbps, zero camera)</span>
                </>
              ) : (
                <>
                  <span className="flex size-12 items-center justify-center rounded-full bg-stage-control">
                    <VideoOffIcon size={20} strokeWidth={2.2} className="text-stage-ink-muted" />
                  </span>
                  <span className="text-xs">Camera preview unavailable</span>
                </>
              )}
            </div>
          )}

          <div className="absolute bottom-3 left-3 flex items-center gap-1.5 rounded-lg bg-stage-scrim px-2.5 py-1 text-[11px] font-medium text-stage-ink backdrop-blur-md">
            <span className="size-1.5 rounded-full bg-presence-available" />
            <span>{CALL_QUALITY_PRESETS[preset].shortLabel}</span>
            <span className="text-stage-ink-faint">·</span>
            <span className="text-stage-ink-muted">H.264/HEVC</span>
          </div>

          <button
            type="button"
            aria-pressed={joinMuted}
            onClick={() => setJoinMuted((muted) => !muted)}
            className={`absolute right-3 bottom-3 inline-flex h-8 items-center gap-2 rounded-full px-3 text-xs font-medium backdrop-blur-md transition-colors ${
              joinMuted
                ? "bg-stage-muted-bg text-stage-muted-fg ring-1 ring-stage-muted-ring hover:bg-stage-muted-bg-hover"
                : "bg-stage-scrim text-stage-ink hover:bg-stage-control-hover"
            }`}
          >
            {joinMuted ? (
              <>
                <MicOffIcon {...MARKER_ICON} />
                <span>Join muted</span>
              </>
            ) : (
              <>
                <MicIcon {...MARKER_ICON} />
                <span>Mic on</span>
                <span className="flex h-3 items-end gap-0.5" aria-hidden="true">
                  {METER_BAR_THRESHOLDS.map((threshold) => (
                    <span
                      key={threshold}
                      className={`w-0.5 rounded-full transition-all ${
                        micLevel >= threshold
                          ? "h-3 bg-presence-available"
                          : "h-1.5 bg-stage-ink-faint"
                      }`}
                    />
                  ))}
                </span>
              </>
            )}
          </button>
        </div>

        <div className="mt-4">
          <div className="grid grid-cols-4 gap-1.5 rounded-full bg-stage-pill p-1">
            {PRESET_ORDER.map((choice) => {
              const selected = preset === choice;
              return (
                <button
                  key={choice}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setPreset(choice)}
                  className={`flex h-8 items-center justify-center rounded-full px-2 text-xs font-medium transition-colors ${
                    selected
                      ? "bg-stage-cta-bg text-stage-accent-fg"
                      : "text-stage-ink-muted hover:text-stage-ink"
                  }`}
                >
                  {CALL_QUALITY_PRESETS[choice].shortLabel}
                </button>
              );
            })}
          </div>
          <p className="mt-2 text-center text-[11px] text-stage-ink-subtle">
            {CALL_QUALITY_PRESETS[preset].label}
          </p>
        </div>

        {hasDevices ? (
          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
            {devices.microphones.length > 0 ? (
              <label className="flex min-w-0 flex-col gap-1">
                <span className="text-[11px] font-medium text-stage-ink-subtle">Microphone</span>
                <select
                  aria-label="Microphone"
                  value={deviceSelection.audioInputId ?? ""}
                  onChange={(event) =>
                    onChangeDevices({
                      ...deviceSelection,
                      audioInputId: event.target.value || null,
                    })
                  }
                  className="h-8 truncate rounded-lg border border-stage-border bg-stage-well px-2 text-xs text-stage-ink outline-none focus:border-stage-ink-muted"
                >
                  <option value="">System default</option>
                  {devices.microphones.map((device) => (
                    <option key={device.deviceId} value={device.deviceId}>
                      {device.label}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}

            {devices.speakers.length > 0 ? (
              <label className="flex min-w-0 flex-col gap-1">
                <span className="text-[11px] font-medium text-stage-ink-subtle">Speaker</span>
                <select
                  aria-label="Speaker"
                  value={deviceSelection.audioOutputId ?? ""}
                  onChange={(event) =>
                    onChangeDevices({
                      ...deviceSelection,
                      audioOutputId: event.target.value || null,
                    })
                  }
                  className="h-8 truncate rounded-lg border border-stage-border bg-stage-well px-2 text-xs text-stage-ink outline-none focus:border-stage-ink-muted"
                >
                  <option value="">System default</option>
                  {devices.speakers.map((device) => (
                    <option key={device.deviceId} value={device.deviceId}>
                      {device.label}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}

            {devices.cameras.length > 0 ? (
              <label className="flex min-w-0 flex-col gap-1">
                <span className="text-[11px] font-medium text-stage-ink-subtle">Camera</span>
                <select
                  aria-label="Camera"
                  value={deviceSelection.videoInputId ?? ""}
                  onChange={(event) =>
                    onChangeDevices({
                      ...deviceSelection,
                      videoInputId: event.target.value || null,
                    })
                  }
                  className="h-8 truncate rounded-lg border border-stage-border bg-stage-well px-2 text-xs text-stage-ink outline-none focus:border-stage-ink-muted"
                >
                  <option value="">System default</option>
                  {devices.cameras.map((device) => (
                    <option key={device.deviceId} value={device.deviceId}>
                      {device.label}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
          </div>
        ) : null}

        {error !== null ? (
          <p className="mt-3 max-h-24 overflow-y-auto rounded-xl bg-stage-muted-bg px-3 py-2 text-xs break-words text-stage-muted-fg ring-1 ring-stage-muted-ring">
            {error}
          </p>
        ) : null}

        <div className="mt-5 flex items-center justify-between gap-2">
          {target.joinUrl ? (
            <button
              type="button"
              onClick={() => {
                void openExternalLink(target.joinUrl as string);
                onClose();
              }}
              className="inline-flex h-10 items-center gap-1.5 rounded-full px-3 text-xs font-medium text-stage-ink-muted transition-colors hover:bg-stage-control hover:text-stage-ink"
            >
              Browser
              <ExternalLinkIcon {...MARKER_ICON} />
            </button>
          ) : (
            <span />
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-10 items-center justify-center rounded-full bg-stage-control px-4 text-xs font-medium text-stage-ink transition-colors hover:bg-stage-control-hover"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={joining}
              onClick={() => void stopPreviewAndJoin()}
              className="inline-flex h-10 items-center justify-center gap-2 rounded-full bg-stage-cta-bg px-5 text-xs font-semibold text-stage-accent-fg transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              {audioOnly ? <PhoneIcon {...SMALL_ICON} /> : <VideoIcon {...SMALL_ICON} />}
              {joining ? "Connecting..." : "Join call"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
