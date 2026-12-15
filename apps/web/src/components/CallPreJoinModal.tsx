import type { CallQualityPreset } from "@teamdust/contracts";
import { ExternalLinkIcon, MicIcon, PhoneIcon, VideoIcon, VideoOffIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { CALL_QUALITY_PRESETS } from "../calling/WebRtcCallEngine.ts";
import { openExternalLink } from "../lib/external.ts";
import { Button } from "./ui/button.tsx";
import { IconButton } from "./ui/icon-button.tsx";
import { ICON } from "./ui/icons.tsx";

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
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-popover border border-popover-border bg-popover p-5 shadow-popover"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-type-label uppercase text-muted">
              {target.kind === "meeting" ? "Teams Meeting" : "Direct Call"}
            </p>
            <h2 className="mt-0.5 truncate text-ui font-semibold text-fg">{target.title}</h2>
          </div>
          <IconButton label="Cancel" size="header" onClick={onClose}>
            <XIcon {...ICON} />
          </IconButton>
        </div>

        <div className="mt-4 overflow-hidden rounded-row border border-hairline bg-ground">
          {!audioOnly && previewStream !== null ? (
            <video
              ref={videoRef}
              autoPlay
              muted
              playsInline
              className="aspect-video w-full scale-x-[-1] object-cover"
            />
          ) : (
            <div className="flex aspect-video w-full flex-col items-center justify-center gap-2 text-secondary">
              {audioOnly ? (
                <>
                  <MicIcon size={24} strokeWidth={1.8} className="text-icon" />
                  <span className="text-label">Audio-only mode (~40 kbps, zero camera)</span>
                </>
              ) : (
                <>
                  <VideoOffIcon size={24} strokeWidth={1.8} className="text-icon" />
                  <span className="text-label">Camera preview unavailable</span>
                </>
              )}
            </div>
          )}
        </div>

        <div className="mt-4">
          <p className="mb-2 text-type-label uppercase text-muted">Bandwidth & Quality</p>
          <div className="grid grid-cols-4 gap-1.5">
            {PRESET_ORDER.map((choice) => {
              const selected = preset === choice;
              return (
                <button
                  key={choice}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setPreset(choice)}
                  className={`flex h-chip items-center justify-center rounded-full px-2 text-label transition-colors ${
                    selected
                      ? "bg-popover-chosen font-medium text-fg ring-1 ring-inset ring-pill-border"
                      : "bg-soft text-fg-read hover:text-fg"
                  }`}
                >
                  {CALL_QUALITY_PRESETS[choice].shortLabel}
                </button>
              );
            })}
          </div>
          <p className="mt-1.5 text-row-meta text-secondary">
            {CALL_QUALITY_PRESETS[preset].label} · Hardware H.264/HEVC prioritized
          </p>
        </div>

        {error !== null ? (
          <p className="mt-3 max-h-24 overflow-y-auto break-words rounded-row bg-soft px-3 py-2 text-label text-fg">
            {error}
          </p>
        ) : null}

        <div className="mt-5 flex items-center justify-between gap-2">
          {target.joinUrl ? (
            <Button
              tone="plain"
              onClick={() => {
                void openExternalLink(target.joinUrl as string);
                onClose();
              }}
              className="h-header-button px-2.5 text-label text-secondary"
            >
              Browser
              <ExternalLinkIcon size={13} strokeWidth={2.2} />
            </Button>
          ) : (
            <span />
          )}

          <div className="flex items-center gap-2">
            <Button tone="plain" onClick={onClose} className="h-header-button px-3 text-label">
              Cancel
            </Button>
            <Button
              tone="main"
              disabled={joining}
              onClick={() => void stopPreviewAndJoin()}
              className="h-header-button px-4 text-label"
            >
              {audioOnly ? (
                <PhoneIcon size={14} strokeWidth={2.2} />
              ) : (
                <VideoIcon size={14} strokeWidth={2.2} />
              )}
              {joining ? "Connecting..." : "Join call"}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
