import type { CallQualityPreset } from "@teamdust/contracts";
import { ExternalLinkIcon, MicIcon, PhoneIcon, VideoIcon, VideoOffIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { CALL_QUALITY_PRESETS } from "../calling/WebRtcCallEngine.ts";
import { openExternalLink } from "../lib/external.ts";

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
  readonly onClose: () => void;
  readonly onJoin: (options: {
    readonly audioOnly: boolean;
    readonly qualityPreset: CallQualityPreset;
  }) => Promise<void>;
}

const PRESET_ORDER: ReadonlyArray<CallQualityPreset> = ["audio", "eco", "balanced", "crisp"];

export function CallPreJoinModal(props: CallPreJoinModalProps) {
  if (props.target === null) return null;
  const dialogKey = `${props.target.kind}:${props.target.joinUrl ?? props.target.peerMri ?? props.target.title}`;
  return <CallPreJoinDialog key={dialogKey} {...props} target={props.target} />;
}

function CallPreJoinDialog({
  target,
  joining,
  error,
  onClose,
  onJoin,
}: Omit<CallPreJoinModalProps, "target"> & { readonly target: CallLaunchTarget }) {
  const [preset, setPreset] = useState<CallQualityPreset>(() =>
    target.defaultAudioOnly ? "audio" : "balanced",
  );
  const [previewStream, setPreviewStream] = useState<MediaStream | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const audioOnly = preset === "audio";

  useEffect(() => {
    if (audioOnly) return;

    let cancelled = false;
    let opened: MediaStream | null = null;
    if (typeof navigator !== "undefined" && navigator.mediaDevices?.getUserMedia) {
      const spec = CALL_QUALITY_PRESETS[preset];
      void navigator.mediaDevices
        .getUserMedia({
          audio: false,
          video: {
            width: { ideal: spec.width, max: spec.width },
            height: { ideal: spec.height, max: spec.height },
            frameRate: { ideal: spec.maxFramerate, max: spec.maxFramerate },
          },
        })
        .then((stream) => {
          if (cancelled) {
            for (const track of stream.getTracks()) track.stop();
            return;
          }
          opened = stream;
          setPreviewStream(stream);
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
  }, [audioOnly, preset]);

  useEffect(() => {
    const el = videoRef.current;
    if (el === null) return;
    el.srcObject = audioOnly ? null : previewStream;
  }, [audioOnly, previewStream]);

  const stopPreviewAndJoin = async () => {
    if (previewStream !== null) {
      for (const track of previewStream.getTracks()) track.stop();
      setPreviewStream(null);
    }
    await onJoin({ audioOnly, qualityPreset: preset });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Join ${target.title}`}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg overflow-hidden rounded-3xl border border-white/10 bg-[#17191e] p-5 text-white shadow-[0_24px_64px_rgba(0,0,0,0.55)]"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[11px] font-medium uppercase tracking-wider text-white/50">
              {target.kind === "meeting" ? "Teams Meeting" : "Direct Call"}
            </p>
            <h2 className="mt-0.5 truncate text-base font-semibold text-white">{target.title}</h2>
          </div>
          <button
            type="button"
            aria-label="Cancel"
            onClick={onClose}
            className="inline-flex size-8 items-center justify-center rounded-full bg-white/[0.08] text-white/75 transition-colors hover:bg-white/[0.15] hover:text-white"
          >
            <XIcon size={15} strokeWidth={2.2} />
          </button>
        </div>

        <div className="relative mt-4 overflow-hidden rounded-2xl bg-[#0e1013] ring-1 ring-white/[0.08]">
          {!audioOnly && previewStream !== null ? (
            <video
              ref={videoRef}
              autoPlay
              muted
              playsInline
              className="aspect-video w-full scale-x-[-1] object-cover"
            />
          ) : (
            <div className="flex aspect-video w-full flex-col items-center justify-center gap-2.5 text-white/65">
              {audioOnly ? (
                <>
                  <span className="flex size-12 items-center justify-center rounded-full bg-white/[0.08]">
                    <MicIcon size={20} strokeWidth={1.9} className="text-white/85" />
                  </span>
                  <span className="text-xs">Audio-only mode (~40 kbps, zero camera)</span>
                </>
              ) : (
                <>
                  <span className="flex size-12 items-center justify-center rounded-full bg-white/[0.08]">
                    <VideoOffIcon size={20} strokeWidth={1.9} className="text-white/75" />
                  </span>
                  <span className="text-xs">Camera preview unavailable</span>
                </>
              )}
            </div>
          )}

          <div className="absolute bottom-3 left-3 flex items-center gap-1.5 rounded-lg bg-black/55 px-2.5 py-1 text-[11px] font-medium text-white/90 backdrop-blur-md">
            <span className="size-1.5 rounded-full bg-presence-available" />
            <span>{CALL_QUALITY_PRESETS[preset].shortLabel}</span>
            <span className="text-white/45">·</span>
            <span className="text-white/75">H.264/HEVC</span>
          </div>
        </div>

        <div className="mt-4">
          <div className="grid grid-cols-4 gap-1.5 rounded-full bg-white/[0.06] p-1">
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
                      ? "bg-white text-[#111316] shadow-sm"
                      : "text-white/70 hover:text-white"
                  }`}
                >
                  {CALL_QUALITY_PRESETS[choice].shortLabel}
                </button>
              );
            })}
          </div>
          <p className="mt-2 text-center text-[11px] text-white/55">
            {CALL_QUALITY_PRESETS[preset].label}
          </p>
        </div>

        {error !== null ? (
          <p className="mt-3 max-h-24 overflow-y-auto break-words rounded-xl bg-[#ea4335]/15 px-3 py-2 text-xs text-[#f28b82] ring-1 ring-[#ea4335]/30">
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
              className="inline-flex h-10 items-center gap-1.5 rounded-full px-3 text-xs font-medium text-white/65 transition-colors hover:bg-white/[0.08] hover:text-white"
            >
              Browser
              <ExternalLinkIcon size={13} strokeWidth={2.2} />
            </button>
          ) : (
            <span />
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-10 items-center justify-center rounded-full bg-white/[0.08] px-4 text-xs font-medium text-white/85 transition-colors hover:bg-white/[0.14]"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={joining}
              onClick={() => void stopPreviewAndJoin()}
              className="inline-flex h-10 items-center justify-center gap-2 rounded-full bg-white px-5 text-xs font-semibold text-[#111316] transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              {audioOnly ? (
                <PhoneIcon size={14} strokeWidth={2.2} />
              ) : (
                <VideoIcon size={14} strokeWidth={2.2} />
              )}
              {joining ? "Connecting..." : "Join call"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
