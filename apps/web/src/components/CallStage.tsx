import type { CallQualityPreset, CallSnapshot, Message } from "@teamdust/contracts";
import {
  ChevronUpIcon,
  Maximize2Icon,
  MessageSquareIcon,
  MicIcon,
  MicOffIcon,
  Minimize2Icon,
  MonitorUpIcon,
  PhoneOffIcon,
  PictureInPicture2Icon,
  SendHorizontalIcon,
  SlidersHorizontalIcon,
  UsersIcon,
  VideoIcon,
  VideoOffIcon,
  XIcon,
} from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";

import {
  applyAudioSinkId,
  type CallDeviceSelection,
  type CallMediaDeviceOption,
  type CallMediaDevices,
} from "../calling/callDevices.ts";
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

function formatMessageTime(iso: string): string {
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return "";
  return new Date(parsed).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function isEditableElement(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (el === null) return false;
  return el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable;
}

function isInteractiveForSpace(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (el === null) return false;
  return (
    isEditableElement(el) ||
    el.tagName === "BUTTON" ||
    el.tagName === "SELECT" ||
    el.tagName === "A"
  );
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

function RemoteAudioSink({
  track,
  audioOutputId,
}: {
  readonly track: RemoteMediaTrack;
  readonly audioOutputId: string | null;
}) {
  const ref = useRef<HTMLAudioElement | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (el === null) return;
    el.srcObject = track.stream;
    void applyAudioSinkId(el, audioOutputId);
  }, [audioOutputId, track.stream]);
  return <audio ref={ref} autoPlay playsInline />;
}

export function CallAudioSinks({
  remoteTracks,
  audioOutputId = null,
}: {
  readonly remoteTracks: ReadonlyArray<RemoteMediaTrack>;
  readonly audioOutputId?: string | null;
}) {
  const remoteAudios = remoteTracks.filter((track) => track.kind === "audio");
  return (
    <>
      {remoteAudios.map((track) => (
        <RemoteAudioSink key={track.id} track={track} audioOutputId={audioOutputId} />
      ))}
    </>
  );
}

function DeviceMenuGroup({
  heading,
  options,
  selectedId,
  onSelect,
}: {
  readonly heading: string;
  readonly options: ReadonlyArray<CallMediaDeviceOption>;
  readonly selectedId: string | null;
  readonly onSelect: (deviceId: string | null) => void;
}) {
  if (options.length === 0) return null;
  return (
    <div className="py-1">
      <p className="px-2.5 pt-1 pb-1 text-[11px] font-medium uppercase tracking-wide text-stage-ink-subtle">
        {heading}
      </p>
      <div className="flex flex-col gap-0.5">
        <button
          type="button"
          role="menuitemradio"
          aria-checked={selectedId === null}
          onClick={() => onSelect(null)}
          className={`flex items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs transition-colors ${
            selectedId === null
              ? "bg-stage-control-active font-medium text-stage-ink"
              : "text-stage-ink-muted hover:bg-stage-pill hover:text-stage-ink"
          }`}
        >
          <span className="truncate">System default</span>
          {selectedId === null ? (
            <span className="size-1.5 shrink-0 rounded-full bg-presence-available" />
          ) : null}
        </button>
        {options.map((device) => {
          const active = selectedId === device.deviceId;
          return (
            <button
              key={device.deviceId}
              type="button"
              role="menuitemradio"
              aria-checked={active}
              onClick={() => onSelect(device.deviceId)}
              className={`flex items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs transition-colors ${
                active
                  ? "bg-stage-control-active font-medium text-stage-ink"
                  : "text-stage-ink-muted hover:bg-stage-pill hover:text-stage-ink"
              }`}
            >
              <span className="truncate">{device.label}</span>
              {active ? (
                <span className="size-1.5 shrink-0 rounded-full bg-presence-available" />
              ) : null}
            </button>
          );
        })}
      </div>
    </div>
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
  readonly speakingWhileMuted: boolean;
  readonly devices: CallMediaDevices;
  readonly deviceSelection: CallDeviceSelection;
  readonly chatMessages: ReadonlyArray<
    Pick<Message, "id" | "fromDisplayName" | "plainText" | "createdAt" | "deleted">
  >;
  readonly onMinimize: () => void;
  readonly onToggleMute: () => void;
  readonly onSetMuted: (muted: boolean) => void;
  readonly onToggleCamera: () => void;
  readonly onToggleScreenShare: () => void;
  readonly onSelectPreset: (preset: CallQualityPreset) => void;
  readonly onChangeDevices: (next: CallDeviceSelection) => void;
  readonly onRefreshDevices: () => void;
  readonly onOpenChatDrawer: () => void;
  readonly onSendChatMessage: (text: string) => Promise<string | null>;
  readonly onLeave: () => void;
}

export function CallStage({
  call,
  localStream,
  remoteTracks,
  stats,
  speakingWhileMuted,
  devices,
  deviceSelection,
  chatMessages,
  onMinimize,
  onToggleMute,
  onSetMuted,
  onToggleCamera,
  onToggleScreenShare,
  onSelectPreset,
  onChangeDevices,
  onRefreshDevices,
  onOpenChatDrawer,
  onSendChatMessage,
  onLeave,
}: CallStageProps) {
  const nowMillis = useNowMillis();
  const stageRef = useRef<HTMLElement | null>(null);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const pttActiveRef = useRef(false);
  const mutedRef = useRef(call.muted);
  const onSetMutedRef = useRef(onSetMuted);
  const [qualityMenuOpen, setQualityMenuOpen] = useState(false);
  const [devicesMenuOpen, setDevicesMenuOpen] = useState(false);
  const [activeDrawer, setActiveDrawer] = useState<"chat" | "people" | null>(null);
  const [pipActive, setPipActive] = useState(false);
  const [pttActive, setPttActive] = useState(false);
  const [chatDraft, setChatDraft] = useState("");
  const [chatSending, setChatSending] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const visibleChatMessages = chatMessages.filter((msg) => !msg.deleted);

  useEffect(() => {
    mutedRef.current = call.muted;
  }, [call.muted]);

  useEffect(() => {
    onSetMutedRef.current = onSetMuted;
  }, [onSetMuted]);

  useEffect(() => {
    const el = localVideoRef.current;
    if (el !== null) el.srcObject = localStream;
  }, [localStream]);

  useEffect(() => {
    if (activeDrawer === "chat" && visibleChatMessages.length > 0) {
      chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [activeDrawer, visibleChatMessages.length]);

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
    return () => {
      if (pttActiveRef.current) {
        pttActiveRef.current = false;
        onSetMutedRef.current(true);
      }
    };
  }, []);

  useEffect(() => {
    const releasePtt = () => {
      if (!pttActiveRef.current) return;
      pttActiveRef.current = false;
      setPttActive(false);
      onSetMutedRef.current(true);
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.code === "Space" || event.key === " ") {
        if (isInteractiveForSpace(event.target)) return;
        if (mutedRef.current && !pttActiveRef.current && !event.repeat) {
          event.preventDefault();
          pttActiveRef.current = true;
          setPttActive(true);
          onSetMutedRef.current(false);
        } else if (pttActiveRef.current) {
          event.preventDefault();
        }
        return;
      }
      if (isEditableElement(event.target)) return;
      const key = event.key.toLowerCase();
      if (key === "m") {
        event.preventDefault();
        pttActiveRef.current = false;
        setPttActive(false);
        onToggleMute();
      } else if (key === "v") {
        event.preventDefault();
        onToggleCamera();
      } else if (key === "s") {
        event.preventDefault();
        onToggleScreenShare();
      } else if (key === "escape") {
        if (qualityMenuOpen) setQualityMenuOpen(false);
        else if (devicesMenuOpen) setDevicesMenuOpen(false);
        else if (activeDrawer !== null) setActiveDrawer(null);
      }
    };

    const onKeyUp = (event: KeyboardEvent) => {
      if (event.code === "Space" || event.key === " ") {
        if (pttActiveRef.current) {
          event.preventDefault();
          releasePtt();
        }
      }
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", releasePtt);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", releasePtt);
    };
  }, [
    activeDrawer,
    devicesMenuOpen,
    onToggleCamera,
    onToggleMute,
    onToggleScreenShare,
    qualityMenuOpen,
  ]);

  const toggleDrawer = (tab: "chat" | "people") => {
    setQualityMenuOpen(false);
    setDevicesMenuOpen(false);
    if (activeDrawer === tab) {
      setActiveDrawer(null);
      return;
    }
    setActiveDrawer(tab);
    if (tab === "chat") {
      onOpenChatDrawer();
    }
  };

  const handleSubmitChat = async (event: React.FormEvent) => {
    event.preventDefault();
    const submitted = chatDraft;
    const trimmed = submitted.trim();
    if (trimmed.length === 0 || chatSending) return;
    setChatSending(true);
    setChatError(null);
    setChatDraft("");
    try {
      const errorMessage = await onSendChatMessage(trimmed);
      if (errorMessage !== null) {
        setChatDraft((current) => (current.length === 0 ? submitted : current));
        setChatError(errorMessage);
      }
    } finally {
      setChatSending(false);
    }
  };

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
  const hasDevices =
    devices.microphones.length > 0 || devices.speakers.length > 0 || devices.cameras.length > 0;

  let telemetryPill = call.audioOnly
    ? "Opus Audio"
    : `${stats.videoCodec ?? "H.264"} · ${CALL_QUALITY_PRESETS[call.qualityPreset].shortLabel}`;
  if (stats.rttMs !== null) telemetryPill += ` · ${stats.rttMs} ms`;
  if (totalKbps > 0) telemetryPill += ` · ${totalKbps} kbps`;

  const gridColsClass =
    call.participants.length <= 2
      ? "grid-cols-1 sm:grid-cols-2 max-w-4xl"
      : "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 max-w-5xl";

  let statusBanner: ReactNode = null;
  if (pttActive) {
    statusBanner = (
      <div
        role="status"
        className="pointer-events-none absolute bottom-24 left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-full border border-stage-border bg-stage-dock/95 px-3.5 py-1.5 text-xs font-medium text-stage-ink shadow-popover backdrop-blur-xl"
      >
        <span className="size-2 rounded-full bg-presence-available" />
        <span>Push-to-talk active</span>
      </div>
    );
  } else if (speakingWhileMuted && call.muted) {
    statusBanner = (
      <div
        role="status"
        className="absolute bottom-24 left-1/2 flex -translate-x-1/2 items-center gap-2.5 rounded-full border border-stage-muted-ring bg-stage-dock/95 py-1.5 pr-2 pl-3.5 text-xs font-medium text-stage-ink shadow-popover backdrop-blur-xl"
      >
        <MicOffIcon {...MARKER_ICON} className="text-stage-muted-fg" />
        <span>You’re muted</span>
        <button
          type="button"
          onClick={() => onSetMuted(false)}
          className="rounded-full bg-stage-cta-bg px-2.5 py-0.5 text-[11px] font-semibold text-stage-accent-fg transition-opacity hover:opacity-90"
        >
          Unmute
        </button>
      </div>
    );
  }

  let drawerBody: ReactNode = null;
  if (activeDrawer === "people") {
    drawerBody = (
      <div className="flex-1 overflow-y-auto p-3">
        <div className="flex flex-col gap-1.5">
          {call.participants.map((participant) => {
            const speaking =
              participant.isSpeaking ||
              (call.dominantSpeakerMri !== null &&
                participant.mri.toLowerCase() === call.dominantSpeakerMri.toLowerCase());
            const label =
              participant.isSelf && participant.displayName.toLowerCase() !== "you"
                ? `${participant.displayName} (You)`
                : participant.displayName;
            let statusText = "Connected";
            if (participant.muted) statusText = "Muted";
            else if (speaking) statusText = "Speaking";
            return (
              <div
                key={participant.mri}
                className="flex items-center justify-between gap-2.5 rounded-xl bg-stage-tile px-2.5 py-2"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <div
                    className={`rounded-full ${speaking ? "ring-2 ring-presence-available" : ""}`}
                  >
                    <SenderAvatar
                      label={participant.displayName}
                      seed={participant.mri}
                      own={participant.isSelf}
                      size={28}
                    />
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-xs font-medium text-stage-ink">{label}</p>
                    <p className="text-[11px] text-stage-ink-subtle">{statusText}</p>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5 text-stage-ink-muted">
                  {participant.screenSharing ? <MonitorUpIcon {...MARKER_ICON} /> : null}
                  {participant.videoEnabled ? <VideoIcon {...MARKER_ICON} /> : null}
                  {participant.muted ? (
                    <MicOffIcon {...MARKER_ICON} className="text-stage-muted-fg" />
                  ) : (
                    <MicIcon {...MARKER_ICON} />
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  } else if (activeDrawer === "chat" && call.conversationId === null) {
    drawerBody = (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
        <p className="text-xs text-stage-ink-muted">No linked chat for this call.</p>
        <button
          type="button"
          onClick={onMinimize}
          className="rounded-full bg-stage-control px-3.5 py-1.5 text-xs font-medium text-stage-ink transition-colors hover:bg-stage-control-hover"
        >
          Browse all chats
        </button>
      </div>
    );
  } else if (activeDrawer === "chat") {
    drawerBody = (
      <>
        <div className="flex-1 space-y-3 overflow-y-auto p-3">
          {visibleChatMessages.length === 0 ? (
            <p className="py-8 text-center text-xs text-stage-ink-subtle">No messages yet.</p>
          ) : (
            visibleChatMessages.map((msg) => (
              <div key={msg.id} className="space-y-0.5">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="truncate text-xs font-medium text-stage-ink">
                    {msg.fromDisplayName}
                  </span>
                  <span className="tabular shrink-0 text-[10px] text-stage-ink-subtle">
                    {formatMessageTime(msg.createdAt)}
                  </span>
                </div>
                <p className="break-words whitespace-pre-wrap text-xs leading-relaxed text-stage-ink-muted">
                  {msg.plainText}
                </p>
              </div>
            ))
          )}
          <div ref={chatEndRef} />
        </div>
        {chatError !== null ? (
          <p
            role="alert"
            className="border-t border-stage-border px-3 pt-2 text-[11px] text-stage-muted-fg"
          >
            {chatError}
          </p>
        ) : null}
        <form
          onSubmit={(event) => void handleSubmitChat(event)}
          className="flex items-center gap-2 border-t border-stage-border p-3"
        >
          <input
            type="text"
            aria-label="Message meeting chat"
            placeholder="Message chat..."
            value={chatDraft}
            onChange={(event) => {
              setChatDraft(event.target.value);
              if (chatError !== null) setChatError(null);
            }}
            className="h-9 min-w-0 flex-1 rounded-full border border-stage-border bg-stage-well px-3.5 text-xs text-stage-ink placeholder:text-stage-ink-subtle outline-none focus:border-stage-ink-muted"
          />
          <button
            type="submit"
            aria-label="Send message"
            disabled={chatSending || chatDraft.trim().length === 0}
            className="inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-stage-cta-bg text-stage-accent-fg transition-opacity hover:opacity-90 disabled:opacity-40"
          >
            <SendHorizontalIcon size={15} strokeWidth={2.2} />
          </button>
        </form>
      </>
    );
  }

  return (
    <section
      ref={stageRef}
      className="relative flex min-w-0 flex-1 overflow-hidden bg-stage-ground text-stage-ink"
      onClick={() => {
        if (qualityMenuOpen) setQualityMenuOpen(false);
        if (devicesMenuOpen) setDevicesMenuOpen(false);
      }}
    >
      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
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
            <button
              type="button"
              onClick={() => toggleDrawer("people")}
              aria-label={`${call.participants.length} participants`}
              aria-pressed={activeDrawer === "people"}
              className={`tabular inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-stage-border-soft transition-colors ${
                activeDrawer === "people"
                  ? "bg-stage-control-active text-stage-ink"
                  : "bg-stage-pill text-stage-ink hover:bg-stage-control"
              }`}
            >
              <UsersIcon {...MARKER_ICON} className="text-stage-ink-muted" />
              {call.participants.length}
            </button>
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
                      speaking
                        ? "ring-2 ring-presence-available/80"
                        : "ring-1 ring-stage-border-soft"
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

          {statusBanner}
        </div>

        <footer
          className="pointer-events-none absolute inset-x-0 bottom-5 flex justify-center px-4"
          onClick={(event) => event.stopPropagation()}
        >
          <div className="pointer-events-auto relative flex items-center gap-2 rounded-full border border-stage-border bg-stage-dock/92 px-3 py-2 shadow-panel backdrop-blur-xl">
            <div className="flex items-center rounded-full bg-stage-pill p-0.5 ring-1 ring-stage-border-soft">
              <button
                type="button"
                aria-label={call.muted ? "Unmute (M)" : "Mute (M)"}
                title={call.muted ? "Unmute (M)" : "Mute (M)"}
                onClick={onToggleMute}
                className={`inline-flex size-10 items-center justify-center rounded-full transition-colors ${
                  call.muted
                    ? "bg-stage-muted-bg text-stage-muted-fg ring-1 ring-stage-muted-ring hover:bg-stage-muted-bg-hover"
                    : "bg-stage-control-active text-stage-ink hover:bg-stage-control-hover"
                }`}
              >
                {call.muted ? (
                  <MicOffIcon size={18} strokeWidth={2.2} />
                ) : (
                  <MicIcon size={18} strokeWidth={2.2} />
                )}
              </button>
              <button
                type="button"
                aria-label="Audio and video devices"
                aria-expanded={devicesMenuOpen}
                title="Audio and video devices"
                onClick={() => {
                  setQualityMenuOpen(false);
                  const next = !devicesMenuOpen;
                  setDevicesMenuOpen(next);
                  if (next) onRefreshDevices();
                }}
                className="inline-flex h-10 items-center justify-center rounded-full px-2 text-stage-ink transition-colors hover:bg-stage-control"
              >
                <ChevronUpIcon
                  {...MARKER_ICON}
                  className={`text-stage-ink-subtle transition-transform ${devicesMenuOpen ? "rotate-180" : ""}`}
                />
              </button>
            </div>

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
                onClick={() => {
                  setDevicesMenuOpen(false);
                  setQualityMenuOpen((open) => !open);
                }}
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
              aria-label="In-call chat"
              aria-pressed={activeDrawer === "chat"}
              title="In-call chat"
              onClick={() => toggleDrawer("chat")}
              className={`inline-flex size-11 items-center justify-center rounded-full transition-colors ${
                activeDrawer === "chat"
                  ? "bg-stage-share-bg text-stage-accent-fg hover:bg-stage-share-hover"
                  : "bg-stage-control text-stage-ink hover:bg-stage-control-hover"
              }`}
            >
              <MessageSquareIcon size={17} strokeWidth={2.2} />
            </button>

            <button
              type="button"
              aria-label="Minimize to chat bar"
              title="Minimize to chat bar"
              onClick={onMinimize}
              className="inline-flex size-11 items-center justify-center rounded-full bg-stage-control text-stage-ink transition-colors hover:bg-stage-control-hover"
            >
              <Minimize2Icon size={16} strokeWidth={2.2} />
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

            {devicesMenuOpen ? (
              <div
                role="menu"
                aria-label="Audio and video devices"
                className="absolute bottom-16 left-3 max-h-80 w-72 overflow-y-auto rounded-2xl border border-stage-border bg-stage-dock/98 p-2 shadow-popover backdrop-blur-xl"
              >
                {hasDevices ? (
                  <>
                    <DeviceMenuGroup
                      heading="Microphone"
                      options={devices.microphones}
                      selectedId={deviceSelection.audioInputId}
                      onSelect={(audioInputId) => {
                        onChangeDevices({ ...deviceSelection, audioInputId });
                        setDevicesMenuOpen(false);
                      }}
                    />
                    <DeviceMenuGroup
                      heading="Speaker"
                      options={devices.speakers}
                      selectedId={deviceSelection.audioOutputId}
                      onSelect={(audioOutputId) => {
                        onChangeDevices({ ...deviceSelection, audioOutputId });
                        setDevicesMenuOpen(false);
                      }}
                    />
                    <DeviceMenuGroup
                      heading="Camera"
                      options={devices.cameras}
                      selectedId={deviceSelection.videoInputId}
                      onSelect={(videoInputId) => {
                        onChangeDevices({ ...deviceSelection, videoInputId });
                        setDevicesMenuOpen(false);
                      }}
                    />
                  </>
                ) : (
                  <p className="px-2.5 py-2 text-xs text-stage-ink-muted">
                    No media devices detected.
                  </p>
                )}
              </div>
            ) : null}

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
      </div>

      {activeDrawer !== null ? (
        <aside
          aria-label={activeDrawer === "chat" ? "In-call chat" : "Call participants"}
          className="flex w-80 shrink-0 flex-col border-l border-stage-border bg-stage-surface text-stage-ink select-text"
          onClick={(event) => event.stopPropagation()}
        >
          <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-stage-border px-3">
            <div className="flex items-center gap-1 rounded-full bg-stage-pill p-0.5">
              <button
                type="button"
                aria-pressed={activeDrawer === "chat"}
                onClick={() => {
                  setActiveDrawer("chat");
                  onOpenChatDrawer();
                }}
                className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                  activeDrawer === "chat"
                    ? "bg-stage-control-active text-stage-ink"
                    : "text-stage-ink-muted hover:text-stage-ink"
                }`}
              >
                Chat
              </button>
              <button
                type="button"
                aria-pressed={activeDrawer === "people"}
                onClick={() => setActiveDrawer("people")}
                className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                  activeDrawer === "people"
                    ? "bg-stage-control-active text-stage-ink"
                    : "text-stage-ink-muted hover:text-stage-ink"
                }`}
              >
                People ({call.participants.length})
              </button>
            </div>
            <button
              type="button"
              aria-label="Close side panel"
              onClick={() => setActiveDrawer(null)}
              className="inline-flex size-7 items-center justify-center rounded-full text-stage-ink-muted transition-colors hover:bg-stage-control hover:text-stage-ink"
            >
              <XIcon size={15} strokeWidth={2.2} />
            </button>
          </div>
          {drawerBody}
        </aside>
      ) : null}
    </section>
  );
}
