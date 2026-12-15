import type { CallIceServer, CallQualityPreset } from "@teamdust/contracts";

import { createMicLevelMonitor } from "./callDevices.ts";

export interface CallMediaStats {
  readonly audioCodec: string | null;
  readonly videoCodec: string | null;
  readonly rttMs: number | null;
  readonly sendKbps: number;
  readonly recvKbps: number;
  readonly packetLossPct: number | null;
  readonly resolution: string | null;
  readonly iceState: RTCIceConnectionState | "idle";
}

export interface RemoteMediaTrack {
  readonly id: string;
  readonly kind: "audio" | "video";
  readonly stream: MediaStream;
}

export interface QualityPresetSpec {
  readonly label: string;
  readonly shortLabel: string;
  readonly width: number;
  readonly height: number;
  readonly maxFramerate: number;
  readonly maxBitrateBps: number;
  readonly audioOnly: boolean;
}

export const CALL_QUALITY_PRESETS: Readonly<Record<CallQualityPreset, QualityPresetSpec>> = {
  audio: {
    label: "Audio only (~40 kbps)",
    shortLabel: "Audio",
    width: 0,
    height: 0,
    maxFramerate: 0,
    maxBitrateBps: 0,
    audioOnly: true,
  },
  eco: {
    label: "Eco 360p · 15 fps (~300 kbps)",
    shortLabel: "360p",
    width: 640,
    height: 360,
    maxFramerate: 15,
    maxBitrateBps: 300_000,
    audioOnly: false,
  },
  balanced: {
    label: "Balanced 720p · 24 fps (~850 kbps)",
    shortLabel: "720p",
    width: 1280,
    height: 720,
    maxFramerate: 24,
    maxBitrateBps: 850_000,
    audioOnly: false,
  },
  crisp: {
    label: "Crisp 1080p · 30 fps (~1.6 Mbps)",
    shortLabel: "1080p",
    width: 1920,
    height: 1080,
    maxFramerate: 30,
    maxBitrateBps: 1_600_000,
    audioOnly: false,
  },
};

export interface WebRtcEngineCallbacks {
  readonly onLocalStreamChange: (stream: MediaStream | null) => void;
  readonly onRemoteTracksChange: (tracks: ReadonlyArray<RemoteMediaTrack>) => void;
  readonly onStatsChange: (stats: CallMediaStats) => void;
  readonly onScreenShareStopped: () => void;
  readonly onRenegotiationOffer?: (sdpOffer: string, audioOnly: boolean) => Promise<boolean>;
  readonly onHardwareMuteToggle?: () => void;
  readonly onIceRestart?: () => void;
  readonly onSpeakingWhileMutedChange?: (speaking: boolean) => void;
  readonly onAudioInputFallback?: () => void;
  readonly onVideoInputFallback?: () => void;
}

const ICE_GATHER_TIMEOUT_MS = 2_500;
const ICE_DISCONNECTED_RESTART_DELAY_MS = 5_000;
const ICE_FAILED_RESTART_DELAY_MS = 500;
const ICE_RESTART_MIN_INTERVAL_MS = 10_000;
const STATS_POLL_MS = 2_000;
const HARDWARE_CODEC_ORDER = ["video/h264", "video/h265", "video/hevc", "video/av1"];

const EMPTY_STATS: CallMediaStats = {
  audioCodec: null,
  videoCodec: null,
  rttMs: null,
  sendKbps: 0,
  recvKbps: 0,
  packetLossPct: null,
  resolution: null,
  iceState: "idle",
};

function sortHardwareVideoCodecs(codecs: ReadonlyArray<RTCRtpCodec>): Array<RTCRtpCodec> {
  const rankOf = (mime: string): number => {
    const lower = mime.toLowerCase();
    const idx = HARDWARE_CODEC_ORDER.indexOf(lower);
    if (idx >= 0) return idx * 2;
    if (lower === "video/rtx") return 50;
    return 100;
  };
  return [...codecs].sort((a, b) => rankOf(a.mimeType) - rankOf(b.mimeType));
}

function pinHardwareCodecs(pc: RTCPeerConnection): void {
  const capabilities =
    typeof RTCRtpReceiver !== "undefined" && typeof RTCRtpReceiver.getCapabilities === "function"
      ? RTCRtpReceiver.getCapabilities("video")
      : null;
  if (!capabilities || capabilities.codecs.length === 0) return;

  const preferred = sortHardwareVideoCodecs(capabilities.codecs);
  for (const transceiver of pc.getTransceivers()) {
    if (
      transceiver.receiver.track.kind === "video" &&
      typeof transceiver.setCodecPreferences === "function"
    ) {
      try {
        transceiver.setCodecPreferences(preferred);
      } catch {}
    }
  }
}

async function waitForIceGathering(pc: RTCPeerConnection): Promise<void> {
  if (pc.iceGatheringState === "complete") return;
  await new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      pc.removeEventListener("icegatheringstatechange", onState);
      pc.removeEventListener("icecandidate", onCandidate);
      window.clearTimeout(timer);
      resolve();
    };
    const onState = () => {
      if (pc.iceGatheringState === "complete") finish();
    };
    const onCandidate = (event: RTCPeerConnectionIceEvent) => {
      if (event.candidate === null) finish();
    };
    const timer = window.setTimeout(finish, ICE_GATHER_TIMEOUT_MS);
    pc.addEventListener("icegatheringstatechange", onState);
    pc.addEventListener("icecandidate", onCandidate);
  });
}

function stopMediaStream(stream: MediaStream | null): void {
  if (stream === null) return;
  for (const track of stream.getTracks()) {
    try {
      track.stop();
    } catch {}
  }
}

function toRtcIceServers(iceServers: ReadonlyArray<CallIceServer>): Array<RTCIceServer> {
  return iceServers.map((server) => ({
    urls: [...server.urls],
    ...(server.username !== undefined ? { username: server.username } : {}),
    ...(server.credential !== undefined ? { credential: server.credential } : {}),
  }));
}

function setTrackContentHint(track: MediaStreamTrack, hint: "motion" | "detail"): void {
  try {
    track.contentHint = hint;
  } catch {}
}

async function applyAudioSenderPriority(sender: RTCRtpSender): Promise<void> {
  try {
    const params = sender.getParameters();
    const first = params.encodings[0] ?? {};
    params.encodings = [{ ...first, networkPriority: "high" }];
    await sender.setParameters(params);
  } catch {}
}

async function applyVideoSenderParameters(
  sender: RTCRtpSender,
  options: {
    readonly maxBitrate: number;
    readonly maxFramerate: number;
    readonly degradationPreference: RTCDegradationPreference;
  },
): Promise<void> {
  try {
    const params = sender.getParameters();
    const first = params.encodings[0] ?? {};
    params.degradationPreference = options.degradationPreference;
    params.encodings = [
      {
        ...first,
        maxBitrate: options.maxBitrate,
        maxFramerate: options.maxFramerate,
        networkPriority: "medium",
      },
    ];
    await sender.setParameters(params);
  } catch {
    try {
      const fallback = sender.getParameters();
      const first = fallback.encodings[0] ?? {};
      fallback.encodings = [
        {
          ...first,
          maxBitrate: options.maxBitrate,
          maxFramerate: options.maxFramerate,
        },
      ];
      await sender.setParameters(fallback);
    } catch {}
  }
}

function setMediaSessionToggleMicrophone(handler: MediaSessionActionHandler | null): void {
  if (typeof navigator === "undefined" || !navigator.mediaSession) return;
  try {
    navigator.mediaSession.setActionHandler("togglemicrophone" as MediaSessionAction, handler);
  } catch {}
}

function syncMediaSessionMicrophoneActive(active: boolean): void {
  if (typeof navigator === "undefined" || !navigator.mediaSession) return;
  try {
    if (typeof navigator.mediaSession.setMicrophoneActive === "function") {
      void navigator.mediaSession.setMicrophoneActive(active).catch(() => {});
    }
  } catch {}
}

/** On-demand Apple Silicon WebRTC media engine with 0 MB idle footprint and VideoToolbox H.264/HEVC priority. */
export class WebRtcCallEngine {
  private readonly callbacks: WebRtcEngineCallbacks;
  private pc: RTCPeerConnection | null = null;
  private audioTrack: MediaStreamTrack | null = null;
  private pendingAudioTrack: MediaStreamTrack | null = null;
  private cameraTrack: MediaStreamTrack | null = null;
  private screenTrack: MediaStreamTrack | null = null;
  private audioSender: RTCRtpSender | null = null;
  private videoSender: RTCRtpSender | null = null;
  private videoTransceiver: RTCRtpTransceiver | null = null;
  private sessionGeneration = 0;
  private audioDeviceRequestGeneration = 0;
  private cameraRequestGeneration = 0;
  private screenRequestGeneration = 0;
  private isMuted = false;
  private selectedVideoDeviceId: string | undefined;
  private mutedMonitorTrack: MediaStreamTrack | null = null;
  private stopMutedMonitor: (() => void) | null = null;
  private mutedSpeechClearTimer: number | null = null;
  private speakingWhileMuted = false;
  private remoteTracks = new Map<string, RemoteMediaTrack>();
  private statsTimer: number | null = null;
  private lastBytesSent = 0;
  private lastBytesRecv = 0;
  private lastStatsTs = 0;
  private currentPreset: CallQualityPreset = "balanced";
  private visibilityBound = false;
  private onlineBound = false;
  private iceRestartTimer: number | null = null;
  private lastIceRestartAt = 0;
  private iceRestartInFlight = false;

  constructor(callbacks: WebRtcEngineCallbacks) {
    this.callbacks = callbacks;
  }

  private clearIceRestartTimer(): void {
    if (this.iceRestartTimer !== null) {
      window.clearTimeout(this.iceRestartTimer);
      this.iceRestartTimer = null;
    }
  }

  private scheduleIceRestart(delayMs: number): void {
    if (this.pc === null) return;
    this.clearIceRestartTimer();
    const gen = this.sessionGeneration;
    this.iceRestartTimer = window.setTimeout(() => {
      this.iceRestartTimer = null;
      if (gen !== this.sessionGeneration) return;
      void this.triggerIceRestart();
    }, delayMs);
  }

  private hasNegotiatedVideo(pc: RTCPeerConnection): boolean {
    return pc
      .getTransceivers()
      .some((tx) => tx.receiver.track.kind === "video" && tx.currentDirection !== "stopped");
  }

  private async triggerIceRestart(): Promise<void> {
    const pc = this.pc;
    if (pc === null || this.iceRestartInFlight) return;
    if (pc.connectionState === "closed") return;
    const iceState = pc.iceConnectionState;
    if (iceState !== "disconnected" && iceState !== "failed") return;
    if (pc.signalingState !== "stable") {
      this.scheduleIceRestart(ICE_FAILED_RESTART_DELAY_MS);
      return;
    }
    const now = Date.now();
    const elapsedSinceLastRestart = now - this.lastIceRestartAt;
    if (elapsedSinceLastRestart < ICE_RESTART_MIN_INTERVAL_MS) {
      this.scheduleIceRestart(ICE_RESTART_MIN_INTERVAL_MS - elapsedSinceLastRestart);
      return;
    }

    const gen = this.sessionGeneration;
    this.lastIceRestartAt = now;
    this.iceRestartInFlight = true;
    try {
      this.callbacks.onIceRestart?.();
      await this.renegotiateOutbound(!this.hasNegotiatedVideo(pc), true);
    } catch {
    } finally {
      if (gen === this.sessionGeneration) {
        this.iceRestartInFlight = false;
        const currentIceState = pc.iceConnectionState;
        if (
          this.pc === pc &&
          (pc.connectionState as RTCPeerConnectionState) !== "closed" &&
          (currentIceState === "disconnected" || currentIceState === "failed")
        ) {
          this.scheduleIceRestart(ICE_RESTART_MIN_INTERVAL_MS);
        }
      }
    }
  }

  private readonly handleNetworkOnline = (): void => {
    if (this.pc?.iceConnectionState === "failed") {
      this.scheduleIceRestart(ICE_FAILED_RESTART_DELAY_MS);
    }
  };

  private readonly handleVisibilityChange = (): void => {
    const hidden = document.hidden;
    const pipElement = document.pictureInPictureElement;
    const pipTrackIds =
      pipElement instanceof HTMLVideoElement && pipElement.srcObject instanceof MediaStream
        ? new Set(pipElement.srcObject.getVideoTracks().map((track) => track.id))
        : null;
    for (const entry of this.remoteTracks.values()) {
      if (entry.kind === "video") {
        for (const track of entry.stream.getVideoTracks()) {
          track.enabled = !hidden || (pipTrackIds !== null && pipTrackIds.has(track.id));
        }
      }
    }
  };

  private emitLocalPreview(): void {
    const activeVideo = this.screenTrack ?? this.cameraTrack;
    if (activeVideo !== null && activeVideo.readyState === "live") {
      this.callbacks.onLocalStreamChange(new MediaStream([activeVideo]));
      return;
    }
    this.callbacks.onLocalStreamChange(null);
  }

  private emitRemoteTracks(): void {
    this.callbacks.onRemoteTracksChange([...this.remoteTracks.values()]);
  }

  private emitSpeakingWhileMuted(speaking: boolean): void {
    if (this.speakingWhileMuted === speaking) return;
    this.speakingWhileMuted = speaking;
    this.callbacks.onSpeakingWhileMutedChange?.(speaking);
  }

  private stopMutedSpeechMonitor(): void {
    if (this.mutedSpeechClearTimer !== null) {
      window.clearTimeout(this.mutedSpeechClearTimer);
      this.mutedSpeechClearTimer = null;
    }
    if (this.stopMutedMonitor !== null) {
      this.stopMutedMonitor();
      this.stopMutedMonitor = null;
    }
    if (this.mutedMonitorTrack !== null) {
      this.mutedMonitorTrack.stop();
      this.mutedMonitorTrack = null;
    }
    this.emitSpeakingWhileMuted(false);
  }

  private startMutedSpeechMonitor(): void {
    this.stopMutedSpeechMonitor();
    if (!this.isMuted || this.audioTrack === null || this.audioTrack.readyState !== "live") {
      return;
    }
    let clone: MediaStreamTrack;
    try {
      clone = this.audioTrack.clone();
    } catch {
      return;
    }
    clone.enabled = true;
    this.mutedMonitorTrack = clone;
    const gen = this.sessionGeneration;
    let hotCount = 0;
    this.stopMutedMonitor = createMicLevelMonitor(
      new MediaStream([clone]),
      (level) => {
        if (gen !== this.sessionGeneration || !this.isMuted) return;
        if (level >= 0.22) {
          hotCount += 1;
          if (hotCount >= 3) {
            if (this.mutedSpeechClearTimer !== null) {
              window.clearTimeout(this.mutedSpeechClearTimer);
            }
            this.emitSpeakingWhileMuted(true);
            this.mutedSpeechClearTimer = window.setTimeout(() => {
              this.mutedSpeechClearTimer = null;
              if (gen === this.sessionGeneration) {
                this.emitSpeakingWhileMuted(false);
              }
            }, 2_200);
          }
        } else {
          hotCount = 0;
        }
      },
      140,
    );
  }

  private bindAudioTrackEnded(track: MediaStreamTrack): void {
    track.addEventListener("ended", () => {
      if (this.audioTrack !== track || this.pc === null) return;
      void this.switchAudioInput(undefined).then((result) => {
        if (result.ok) this.callbacks.onAudioInputFallback?.();
      });
    });
  }

  private bindCameraTrackEnded(track: MediaStreamTrack): void {
    track.addEventListener("ended", () => {
      if (this.cameraTrack !== track || this.pc === null) return;
      void this.switchVideoInput(undefined).then((result) => {
        if (result.ok) this.callbacks.onVideoInputFallback?.();
      });
    });
  }

  async createOfferSession(options: {
    readonly iceServers: ReadonlyArray<CallIceServer>;
    readonly audioOnly: boolean;
    readonly qualityPreset: CallQualityPreset;
    readonly initialMuted?: boolean;
    readonly audioDeviceId?: string;
    readonly videoDeviceId?: string;
  }): Promise<string> {
    this.dispose();
    const gen = this.sessionGeneration;
    this.isMuted = options.initialMuted ?? false;
    this.selectedVideoDeviceId = options.videoDeviceId;
    this.currentPreset = options.audioOnly ? "audio" : options.qualityPreset;
    const spec = CALL_QUALITY_PRESETS[this.currentPreset];

    setMediaSessionToggleMicrophone(() => {
      this.callbacks.onHardwareMuteToggle?.();
    });

    const pc = new RTCPeerConnection({
      iceServers: toRtcIceServers(options.iceServers),
      bundlePolicy: "max-bundle",
      rtcpMuxPolicy: "require",
      iceCandidatePoolSize: 2,
    });
    this.pc = pc;

    pc.addEventListener("track", (event) => {
      const track = event.track;
      const stream = event.streams[0] ?? new MediaStream([track]);
      const kind = track.kind === "video" ? "video" : "audio";
      this.remoteTracks.set(track.id, { id: track.id, kind, stream });
      track.addEventListener("ended", () => {
        this.remoteTracks.delete(track.id);
        this.emitRemoteTracks();
      });
      this.emitRemoteTracks();
    });

    pc.addEventListener("iceconnectionstatechange", () => {
      void this.pollStats();
      if (this.pc !== pc) return;
      const state = pc.iceConnectionState;
      if (state === "failed") {
        this.scheduleIceRestart(ICE_FAILED_RESTART_DELAY_MS);
      } else if (state === "disconnected") {
        this.scheduleIceRestart(ICE_DISCONNECTED_RESTART_DELAY_MS);
      } else if (state === "connected" || state === "completed") {
        this.clearIceRestartTimer();
      }
    });

    if (typeof navigator !== "undefined" && navigator.mediaDevices?.getUserMedia) {
      const baseAudioConstraints: MediaTrackConstraints = {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      };
      const audioConstraints: MediaTrackConstraints = {
        ...baseAudioConstraints,
        ...(options.audioDeviceId ? { deviceId: { exact: options.audioDeviceId } } : {}),
      };
      const baseVideoConstraints: MediaTrackConstraints = {
        width: { ideal: spec.width, max: spec.width },
        height: { ideal: spec.height, max: spec.height },
        frameRate: { ideal: spec.maxFramerate, max: spec.maxFramerate },
      };
      const videoConstraints: boolean | MediaTrackConstraints = spec.audioOnly
        ? false
        : {
            ...baseVideoConstraints,
            ...(options.videoDeviceId ? { deviceId: { exact: options.videoDeviceId } } : {}),
          };
      let stream: MediaStream | null = null;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: audioConstraints,
          video: videoConstraints,
        });
      } catch {
        if (options.audioDeviceId || options.videoDeviceId) {
          stream = await navigator.mediaDevices
            .getUserMedia({
              audio: baseAudioConstraints,
              video: spec.audioOnly ? false : baseVideoConstraints,
            })
            .catch(() => null);
        }
        if (stream === null && !spec.audioOnly) {
          stream = await navigator.mediaDevices
            .getUserMedia({ audio: baseAudioConstraints, video: false })
            .catch(() => null);
        }
      }
      if (gen !== this.sessionGeneration) {
        if (stream !== null) stopMediaStream(stream);
        return "";
      }
      this.audioTrack = stream?.getAudioTracks()[0] ?? null;
      this.cameraTrack = stream?.getVideoTracks()[0] ?? null;
      if (this.cameraTrack !== null) {
        setTrackContentHint(this.cameraTrack, "motion");
        this.bindCameraTrackEnded(this.cameraTrack);
      }
    }

    if (this.audioTrack !== null) {
      this.audioTrack.enabled = !this.isMuted;
      this.bindAudioTrackEnded(this.audioTrack);
      const audioSender = pc.addTrack(this.audioTrack, new MediaStream([this.audioTrack]));
      this.audioSender = audioSender;
      await applyAudioSenderPriority(audioSender);
      if (gen !== this.sessionGeneration) return "";
      syncMediaSessionMicrophoneActive(!this.isMuted);
      if (this.isMuted) {
        this.startMutedSpeechMonitor();
      }
    } else {
      pc.addTransceiver("audio", { direction: "recvonly" });
    }

    if (this.cameraTrack !== null) {
      this.videoSender = pc.addTrack(this.cameraTrack, new MediaStream([this.cameraTrack]));
      this.videoTransceiver =
        pc.getTransceivers().find((t) => t.sender === this.videoSender) ?? null;
      await this.applyQualityParameters(this.currentPreset);
      if (gen !== this.sessionGeneration) return "";
    } else if (!spec.audioOnly) {
      const transceiver = pc.addTransceiver("video", { direction: "recvonly" });
      this.videoTransceiver = transceiver;
      this.videoSender = transceiver.sender;
    }

    pinHardwareCodecs(pc);
    this.emitLocalPreview();

    const offer = await pc.createOffer();
    if (gen !== this.sessionGeneration) return "";
    await pc.setLocalDescription(offer);
    await waitForIceGathering(pc);
    if (gen !== this.sessionGeneration) return "";

    this.startMonitoring();
    return pc.localDescription?.sdp ?? offer.sdp ?? "";
  }

  async applyRemoteAnswer(sdp: string): Promise<void> {
    if (this.pc === null) return;
    await this.pc.setRemoteDescription({ type: "answer", sdp });
  }

  async handleRemoteOffer(sdp: string): Promise<string> {
    if (this.pc === null) return "";
    await this.pc.setRemoteDescription({ type: "offer", sdp });
    const answer = await this.pc.createAnswer();
    await this.pc.setLocalDescription(answer);
    await waitForIceGathering(this.pc);
    return this.pc.localDescription?.sdp ?? answer.sdp ?? "";
  }

  setMuted(muted: boolean): void {
    this.isMuted = muted;
    if (this.audioTrack !== null) {
      this.audioTrack.enabled = !muted;
    }
    if (this.pendingAudioTrack !== null) {
      this.pendingAudioTrack.enabled = !muted;
    }
    syncMediaSessionMicrophoneActive(!muted);
    if (muted) {
      this.startMutedSpeechMonitor();
    } else {
      this.stopMutedSpeechMonitor();
    }
  }

  async switchAudioInput(
    deviceId?: string,
  ): Promise<{ readonly ok: boolean; readonly activeDeviceId: string | null }> {
    const req = ++this.audioDeviceRequestGeneration;
    const gen = this.sessionGeneration;
    if (
      this.pc === null ||
      this.audioSender === null ||
      typeof navigator === "undefined" ||
      !navigator.mediaDevices?.getUserMedia
    ) {
      return { ok: false, activeDeviceId: null };
    }
    const baseConstraints: MediaTrackConstraints = {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    };
    let stream: MediaStream | null = null;
    let usedFallback = false;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          ...baseConstraints,
          ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
        },
        video: false,
      });
    } catch {
      if (deviceId) {
        usedFallback = true;
        stream = await navigator.mediaDevices
          .getUserMedia({ audio: baseConstraints, video: false })
          .catch(() => null);
      }
    }
    if (stream === null) return { ok: false, activeDeviceId: null };
    if (gen !== this.sessionGeneration || req !== this.audioDeviceRequestGeneration) {
      stopMediaStream(stream);
      return { ok: false, activeDeviceId: null };
    }
    const newTrack = stream.getAudioTracks()[0] ?? null;
    if (newTrack === null) {
      stopMediaStream(stream);
      return { ok: false, activeDeviceId: null };
    }
    this.pendingAudioTrack = newTrack;
    newTrack.enabled = !this.isMuted;
    this.bindAudioTrackEnded(newTrack);
    const replaced =
      this.audioSender !== null &&
      (await this.audioSender.replaceTrack(newTrack).then(
        () => true,
        () => false,
      ));
    if (this.pendingAudioTrack === newTrack) {
      this.pendingAudioTrack = null;
    }
    if (!replaced || gen !== this.sessionGeneration || req !== this.audioDeviceRequestGeneration) {
      newTrack.stop();
      return { ok: false, activeDeviceId: null };
    }
    newTrack.enabled = !this.isMuted;
    this.stopMutedSpeechMonitor();
    if (this.audioTrack !== null && this.audioTrack !== newTrack) {
      this.audioTrack.stop();
    }
    this.audioTrack = newTrack;
    if (this.isMuted) {
      this.startMutedSpeechMonitor();
    }
    return { ok: true, activeDeviceId: usedFallback ? null : (deviceId ?? null) };
  }

  async switchVideoInput(
    deviceId?: string,
  ): Promise<{ readonly ok: boolean; readonly activeDeviceId: string | null }> {
    const previousDeviceId = this.selectedVideoDeviceId;
    this.selectedVideoDeviceId = deviceId;
    if (this.cameraTrack === null) {
      return { ok: true, activeDeviceId: deviceId ?? null };
    }
    const ok = await this.setCameraEnabled(true, deviceId);
    if (!ok) {
      if (this.selectedVideoDeviceId === deviceId) {
        this.selectedVideoDeviceId = previousDeviceId;
      }
      return { ok: false, activeDeviceId: previousDeviceId ?? null };
    }
    return { ok: true, activeDeviceId: this.selectedVideoDeviceId ?? null };
  }

  private async renegotiateOutbound(audioOnly: boolean, iceRestart = false): Promise<boolean> {
    if (
      this.pc === null ||
      this.pc.signalingState !== "stable" ||
      !this.callbacks.onRenegotiationOffer
    ) {
      return false;
    }
    const pc = this.pc;
    const isClosed = (): boolean => (pc.signalingState as RTCSignalingState) === "closed";
    pinHardwareCodecs(pc);
    const offer = await pc.createOffer(iceRestart ? { iceRestart: true } : undefined);
    if (this.pc !== pc || isClosed()) return false;
    await pc.setLocalDescription(offer);
    await waitForIceGathering(pc);
    if (this.pc !== pc || isClosed()) return false;
    const sdp = pc.localDescription?.sdp ?? offer.sdp ?? "";
    if (sdp.length === 0) {
      await pc.setLocalDescription({ type: "rollback" }).catch(() => {});
      return false;
    }
    const ok = await this.callbacks.onRenegotiationOffer(sdp, audioOnly).catch(() => false);
    if (!ok) {
      if (this.pc === pc && !isClosed()) {
        await pc.setLocalDescription({ type: "rollback" }).catch(() => {});
      }
      return false;
    }
    return true;
  }

  private async attachOutboundVideoTrack(track: MediaStreamTrack): Promise<boolean> {
    if (this.pc === null) return true;
    const tx = this.videoTransceiver;
    const canSendWithoutRenegotiation =
      tx !== null &&
      (tx.currentDirection === "sendrecv" ||
        tx.currentDirection === "sendonly" ||
        (tx.currentDirection === null &&
          (tx.direction === "sendrecv" || tx.direction === "sendonly")));
    if (this.videoSender !== null && canSendWithoutRenegotiation) {
      await this.videoSender.replaceTrack(track);
      return true;
    }
    if (this.pc.signalingState !== "stable") {
      return false;
    }
    if (this.videoSender !== null && tx !== null && tx.currentDirection !== "stopped") {
      const previousDirection = tx.direction;
      const previousTrack = this.videoSender.track;
      await this.videoSender.replaceTrack(track);
      tx.direction = "sendrecv";
      const ok = await this.renegotiateOutbound(false);
      if (!ok) {
        tx.direction = previousDirection;
        await this.videoSender.replaceTrack(previousTrack).catch(() => {});
        return false;
      }
      return true;
    }
    const pc = this.pc;
    const addedSender = pc.addTrack(track, new MediaStream([track]));
    const addedTx = pc.getTransceivers().find((t) => t.sender === addedSender) ?? null;
    let ok = false;
    try {
      ok = await this.renegotiateOutbound(false);
    } finally {
      if (!ok && this.pc === pc && pc.signalingState !== "closed") {
        try {
          pc.removeTrack(addedSender);
        } catch {}
      }
    }
    if (!ok) {
      return false;
    }
    this.videoSender = addedSender;
    this.videoTransceiver = addedTx;
    return true;
  }

  private async discardCameraTrack(track: MediaStreamTrack): Promise<void> {
    track.stop();
    if (this.cameraTrack === track) this.cameraTrack = null;
    if (this.videoSender?.track === track) {
      await this.videoSender.replaceTrack(this.screenTrack ?? null).catch(() => {});
    }
    this.emitLocalPreview();
  }

  private async discardScreenTrack(track: MediaStreamTrack): Promise<void> {
    track.stop();
    if (this.screenTrack === track) this.screenTrack = null;
    if (this.videoSender?.track === track) {
      await this.videoSender.replaceTrack(this.cameraTrack).catch(() => {});
    }
    this.emitLocalPreview();
  }

  async setCameraEnabled(enabled: boolean, videoDeviceId?: string): Promise<boolean> {
    const cameraReq = ++this.cameraRequestGeneration;
    if (!enabled) {
      if (this.cameraTrack !== null) {
        this.cameraTrack.stop();
        this.cameraTrack = null;
      }
      if (this.screenTrack === null && this.videoSender !== null) {
        await this.videoSender.replaceTrack(null).catch(() => {});
      }
      this.emitLocalPreview();
      return false;
    }

    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      return false;
    }

    const gen = this.sessionGeneration;
    if (videoDeviceId !== undefined) {
      this.selectedVideoDeviceId = videoDeviceId;
    }
    const targetDeviceId = videoDeviceId ?? this.selectedVideoDeviceId;
    const spec =
      this.currentPreset === "audio"
        ? CALL_QUALITY_PRESETS.balanced
        : CALL_QUALITY_PRESETS[this.currentPreset];
    const baseVideoConstraints: MediaTrackConstraints = {
      width: { ideal: spec.width, max: spec.width },
      height: { ideal: spec.height, max: spec.height },
      frameRate: { ideal: spec.maxFramerate, max: spec.maxFramerate },
    };
    let capturedTrack: MediaStreamTrack | null = null;
    let usedFallback = false;
    try {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: {
            ...baseVideoConstraints,
            ...(targetDeviceId ? { deviceId: { exact: targetDeviceId } } : {}),
          },
        });
      } catch {
        if (!targetDeviceId) throw new Error("Camera capture failed.");
        usedFallback = true;
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: baseVideoConstraints,
        });
      }
      if (gen !== this.sessionGeneration || cameraReq !== this.cameraRequestGeneration) {
        stopMediaStream(stream);
        return false;
      }
      if (usedFallback) {
        this.selectedVideoDeviceId = undefined;
      }
      const track = stream.getVideoTracks()[0] ?? null;
      if (track === null) {
        stopMediaStream(stream);
        return false;
      }
      setTrackContentHint(track, "motion");
      this.bindCameraTrackEnded(track);
      capturedTrack = track;
      if (this.cameraTrack !== null && this.cameraTrack !== track) {
        this.cameraTrack.stop();
      }
      this.cameraTrack = track;
      if (this.screenTrack === null) {
        const ok = await this.attachOutboundVideoTrack(track);
        if (!ok || gen !== this.sessionGeneration || cameraReq !== this.cameraRequestGeneration) {
          await this.discardCameraTrack(track);
          return false;
        }
        if (this.videoSender?.track === track) {
          await this.applyQualityParameters(
            this.currentPreset === "audio" ? "balanced" : this.currentPreset,
          );
        }
      }
      this.emitLocalPreview();
      return true;
    } catch {
      if (capturedTrack !== null) {
        await this.discardCameraTrack(capturedTrack);
      }
      return false;
    }
  }

  async setScreenShareEnabled(enabled: boolean): Promise<boolean> {
    const screenReq = ++this.screenRequestGeneration;
    if (!enabled) {
      if (this.screenTrack !== null) {
        this.screenTrack.stop();
        this.screenTrack = null;
      }
      if (this.videoSender !== null) {
        await this.videoSender.replaceTrack(this.cameraTrack).catch(() => {});
        if (this.cameraTrack !== null) {
          const cameraSpec =
            this.currentPreset === "audio"
              ? CALL_QUALITY_PRESETS.balanced
              : CALL_QUALITY_PRESETS[this.currentPreset];
          await applyVideoSenderParameters(this.videoSender, {
            maxBitrate: cameraSpec.maxBitrateBps,
            maxFramerate: cameraSpec.maxFramerate,
            degradationPreference: "maintain-framerate",
          });
        }
      }
      this.emitLocalPreview();
      return false;
    }

    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getDisplayMedia) {
      return false;
    }

    const gen = this.sessionGeneration;
    let capturedTrack: MediaStreamTrack | null = null;
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 15, max: 15 } },
        audio: false,
      });
      if (gen !== this.sessionGeneration || screenReq !== this.screenRequestGeneration) {
        stopMediaStream(stream);
        return false;
      }
      const track = stream.getVideoTracks()[0] ?? null;
      if (track === null) {
        stopMediaStream(stream);
        return false;
      }
      setTrackContentHint(track, "detail");
      capturedTrack = track;
      if (this.screenTrack !== null && this.screenTrack !== track) {
        this.screenTrack.stop();
      }
      track.addEventListener("ended", () => {
        if (this.screenTrack !== track) return;
        this.screenTrack = null;
        if (this.videoSender !== null) {
          const sender = this.videoSender;
          const camera = this.cameraTrack;
          void sender
            .replaceTrack(camera)
            .then(() => {
              if (camera !== null && this.videoSender === sender) {
                const cameraSpec =
                  this.currentPreset === "audio"
                    ? CALL_QUALITY_PRESETS.balanced
                    : CALL_QUALITY_PRESETS[this.currentPreset];
                return applyVideoSenderParameters(sender, {
                  maxBitrate: cameraSpec.maxBitrateBps,
                  maxFramerate: cameraSpec.maxFramerate,
                  degradationPreference: "maintain-framerate",
                });
              }
            })
            .catch(() => {});
        }
        this.emitLocalPreview();
        this.callbacks.onScreenShareStopped();
      });
      this.screenTrack = track;
      const ok = await this.attachOutboundVideoTrack(track);
      if (!ok || gen !== this.sessionGeneration || screenReq !== this.screenRequestGeneration) {
        await this.discardScreenTrack(track);
        return false;
      }
      if (this.videoSender !== null && this.videoSender.track === track) {
        await applyVideoSenderParameters(this.videoSender, {
          maxBitrate: 1_500_000,
          maxFramerate: 15,
          degradationPreference: "maintain-resolution",
        });
      }
      this.emitLocalPreview();
      return true;
    } catch {
      if (capturedTrack !== null) {
        await this.discardScreenTrack(capturedTrack);
      }
      return false;
    }
  }

  async applyQualityParameters(preset: CallQualityPreset): Promise<boolean> {
    const previousPreset = this.currentPreset;
    this.currentPreset = preset;
    const spec = CALL_QUALITY_PRESETS[preset];
    if (spec.audioOnly) {
      await this.setCameraEnabled(false);
      return false;
    }
    if (previousPreset === "audio" && this.cameraTrack === null && this.screenTrack === null) {
      const enabled = await this.setCameraEnabled(true);
      if (!enabled) return false;
    }
    if (this.cameraTrack !== null) {
      await this.cameraTrack
        .applyConstraints({
          width: { ideal: spec.width, max: spec.width },
          height: { ideal: spec.height, max: spec.height },
          frameRate: { ideal: spec.maxFramerate, max: spec.maxFramerate },
        })
        .catch(() => {});
    }
    if (this.videoSender !== null) {
      const isScreen = this.screenTrack !== null && this.videoSender.track === this.screenTrack;
      await applyVideoSenderParameters(this.videoSender, {
        maxBitrate: spec.maxBitrateBps,
        maxFramerate: spec.maxFramerate,
        degradationPreference: isScreen ? "maintain-resolution" : "maintain-framerate",
      });
    }
    return this.cameraTrack !== null;
  }

  private startMonitoring(): void {
    if (!this.visibilityBound && typeof document !== "undefined") {
      document.addEventListener("visibilitychange", this.handleVisibilityChange);
      document.addEventListener("enterpictureinpicture", this.handleVisibilityChange, true);
      document.addEventListener("leavepictureinpicture", this.handleVisibilityChange, true);
      this.visibilityBound = true;
    }
    if (!this.onlineBound && typeof window !== "undefined") {
      window.addEventListener("online", this.handleNetworkOnline);
      this.onlineBound = true;
    }
    if (this.statsTimer === null) {
      this.statsTimer = window.setInterval(() => {
        void this.pollStats();
      }, STATS_POLL_MS);
    }
  }

  private async pollStats(): Promise<void> {
    const pc = this.pc;
    if (pc === null) return;
    try {
      const report = await pc.getStats();
      const codecsById = new Map<string, string>();
      let audioCodec: string | null = null;
      let videoCodec: string | null = null;
      let rttMs: number | null = null;
      let totalSent = 0;
      let totalRecv = 0;
      let packetsLost = 0;
      let packetsRecv = 0;
      let resolution: string | null = null;

      report.forEach((stat) => {
        const entry = stat as Record<string, unknown>;
        if (
          entry.type === "codec" &&
          typeof entry.id === "string" &&
          typeof entry.mimeType === "string"
        ) {
          codecsById.set(entry.id, entry.mimeType.split("/")[1] ?? entry.mimeType);
        }
      });

      report.forEach((stat) => {
        const entry = stat as Record<string, unknown>;
        if (entry.type === "outbound-rtp") {
          if (typeof entry.bytesSent === "number") totalSent += entry.bytesSent;
          const codec =
            typeof entry.codecId === "string" ? (codecsById.get(entry.codecId) ?? null) : null;
          if (entry.kind === "audio" && codec) audioCodec = codec;
          if (entry.kind === "video") {
            if (codec) videoCodec = codec;
            if (typeof entry.frameWidth === "number" && typeof entry.frameHeight === "number") {
              resolution = `${entry.frameWidth}x${entry.frameHeight}`;
            }
          }
        } else if (entry.type === "inbound-rtp") {
          if (typeof entry.bytesReceived === "number") totalRecv += entry.bytesReceived;
          if (typeof entry.packetsLost === "number") packetsLost += entry.packetsLost;
          if (typeof entry.packetsReceived === "number") packetsRecv += entry.packetsReceived;
          const codec =
            typeof entry.codecId === "string" ? (codecsById.get(entry.codecId) ?? null) : null;
          if (entry.kind === "audio" && codec && audioCodec === null) audioCodec = codec;
          if (entry.kind === "video" && codec && videoCodec === null) videoCodec = codec;
        } else if (
          entry.type === "candidate-pair" &&
          entry.state === "succeeded" &&
          typeof entry.currentRoundTripTime === "number"
        ) {
          rttMs = Math.round(entry.currentRoundTripTime * 1000);
        }
      });

      const now = Date.now();
      let sendKbps = 0;
      let recvKbps = 0;
      if (this.lastStatsTs > 0 && now > this.lastStatsTs) {
        const dtSec = (now - this.lastStatsTs) / 1000;
        sendKbps = Math.max(0, Math.round(((totalSent - this.lastBytesSent) * 8) / (dtSec * 1000)));
        recvKbps = Math.max(0, Math.round(((totalRecv - this.lastBytesRecv) * 8) / (dtSec * 1000)));
      }
      this.lastBytesSent = totalSent;
      this.lastBytesRecv = totalRecv;
      this.lastStatsTs = now;

      const totalPackets = packetsLost + packetsRecv;
      const packetLossPct =
        totalPackets > 0 ? Math.round((packetsLost / totalPackets) * 1000) / 10 : null;

      this.callbacks.onStatsChange({
        audioCodec,
        videoCodec,
        rttMs,
        sendKbps,
        recvKbps,
        packetLossPct,
        resolution,
        iceState: pc.iceConnectionState,
      });
    } catch {}
  }

  dispose(): void {
    this.sessionGeneration += 1;
    this.audioDeviceRequestGeneration += 1;
    this.cameraRequestGeneration += 1;
    this.screenRequestGeneration += 1;
    this.clearIceRestartTimer();
    this.stopMutedSpeechMonitor();
    this.isMuted = false;
    this.selectedVideoDeviceId = undefined;
    this.lastIceRestartAt = 0;
    this.iceRestartInFlight = false;
    setMediaSessionToggleMicrophone(null);
    if (this.statsTimer !== null) {
      window.clearInterval(this.statsTimer);
      this.statsTimer = null;
    }
    if (this.visibilityBound && typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", this.handleVisibilityChange);
      document.removeEventListener("enterpictureinpicture", this.handleVisibilityChange, true);
      document.removeEventListener("leavepictureinpicture", this.handleVisibilityChange, true);
      this.visibilityBound = false;
    }
    if (this.onlineBound && typeof window !== "undefined") {
      window.removeEventListener("online", this.handleNetworkOnline);
      this.onlineBound = false;
    }
    this.pendingAudioTrack = null;
    if (this.audioTrack !== null) {
      this.audioTrack.stop();
      this.audioTrack = null;
    }
    if (this.cameraTrack !== null) {
      this.cameraTrack.stop();
      this.cameraTrack = null;
    }
    if (this.screenTrack !== null) {
      this.screenTrack.stop();
      this.screenTrack = null;
    }
    this.audioSender = null;
    this.videoSender = null;
    this.videoTransceiver = null;
    for (const remote of this.remoteTracks.values()) {
      stopMediaStream(remote.stream);
    }
    this.remoteTracks.clear();
    if (this.pc !== null) {
      try {
        this.pc.close();
      } catch {}
      this.pc = null;
    }
    this.lastBytesSent = 0;
    this.lastBytesRecv = 0;
    this.lastStatsTs = 0;
    this.callbacks.onLocalStreamChange(null);
    this.callbacks.onRemoteTracksChange([]);
    this.callbacks.onStatsChange(EMPTY_STATS);
  }
}
