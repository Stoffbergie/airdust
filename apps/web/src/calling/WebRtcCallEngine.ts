import type { CallIceServer, CallQualityPreset } from "@teamdust/contracts";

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
}

const ICE_GATHER_TIMEOUT_MS = 2_500;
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

/** On-demand Apple Silicon WebRTC media engine with 0 MB idle footprint and VideoToolbox H.264/HEVC priority. */
export class WebRtcCallEngine {
  private readonly callbacks: WebRtcEngineCallbacks;
  private pc: RTCPeerConnection | null = null;
  private audioTrack: MediaStreamTrack | null = null;
  private cameraTrack: MediaStreamTrack | null = null;
  private screenTrack: MediaStreamTrack | null = null;
  private videoSender: RTCRtpSender | null = null;
  private videoTransceiver: RTCRtpTransceiver | null = null;
  private sessionGeneration = 0;
  private cameraRequestGeneration = 0;
  private screenRequestGeneration = 0;
  private remoteTracks = new Map<string, RemoteMediaTrack>();
  private statsTimer: number | null = null;
  private lastBytesSent = 0;
  private lastBytesRecv = 0;
  private lastStatsTs = 0;
  private currentPreset: CallQualityPreset = "balanced";
  private visibilityBound = false;

  constructor(callbacks: WebRtcEngineCallbacks) {
    this.callbacks = callbacks;
  }

  hasActiveSession(): boolean {
    return this.pc !== null && this.pc.signalingState !== "closed";
  }

  private readonly handleVisibilityChange = (): void => {
    const hidden = document.hidden;
    for (const entry of this.remoteTracks.values()) {
      if (entry.kind === "video") {
        for (const track of entry.stream.getVideoTracks()) {
          track.enabled = !hidden;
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

  async createOfferSession(options: {
    readonly iceServers: ReadonlyArray<CallIceServer>;
    readonly audioOnly: boolean;
    readonly qualityPreset: CallQualityPreset;
    readonly audioDeviceId?: string;
    readonly videoDeviceId?: string;
  }): Promise<string> {
    this.dispose();
    const gen = this.sessionGeneration;
    this.currentPreset = options.audioOnly ? "audio" : options.qualityPreset;
    const spec = CALL_QUALITY_PRESETS[this.currentPreset];

    const pc = new RTCPeerConnection({
      iceServers: options.iceServers.map((server) => ({
        urls: [...server.urls],
        ...(server.username !== undefined ? { username: server.username } : {}),
        ...(server.credential !== undefined ? { credential: server.credential } : {}),
      })),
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
    });

    if (typeof navigator !== "undefined" && navigator.mediaDevices?.getUserMedia) {
      const audioConstraints: MediaTrackConstraints = {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        ...(options.audioDeviceId ? { deviceId: { exact: options.audioDeviceId } } : {}),
      };
      const videoConstraints: boolean | MediaTrackConstraints = spec.audioOnly
        ? false
        : {
            width: { ideal: spec.width, max: spec.width },
            height: { ideal: spec.height, max: spec.height },
            frameRate: { ideal: spec.maxFramerate, max: spec.maxFramerate },
            ...(options.videoDeviceId ? { deviceId: { exact: options.videoDeviceId } } : {}),
          };
      let stream: MediaStream | null = null;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: audioConstraints,
          video: videoConstraints,
        });
      } catch {
        if (!spec.audioOnly) {
          stream = await navigator.mediaDevices
            .getUserMedia({ audio: audioConstraints, video: false })
            .catch(() => null);
        }
      }
      if (gen !== this.sessionGeneration) {
        if (stream !== null) stopMediaStream(stream);
        return "";
      }
      this.audioTrack = stream?.getAudioTracks()[0] ?? null;
      this.cameraTrack = stream?.getVideoTracks()[0] ?? null;
    }

    if (this.audioTrack !== null) {
      pc.addTrack(this.audioTrack, new MediaStream([this.audioTrack]));
    } else {
      pc.addTransceiver("audio", { direction: "recvonly" });
    }

    if (this.cameraTrack !== null) {
      this.videoSender = pc.addTrack(this.cameraTrack, new MediaStream([this.cameraTrack]));
      this.videoTransceiver =
        pc.getTransceivers().find((t) => t.sender === this.videoSender) ?? null;
      await this.applyQualityParameters(this.currentPreset);
    } else if (!spec.audioOnly) {
      const transceiver = pc.addTransceiver("video", { direction: "recvonly" });
      this.videoTransceiver = transceiver;
      this.videoSender = transceiver.sender;
    }

    pinHardwareCodecs(pc);
    this.emitLocalPreview();

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await waitForIceGathering(pc);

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
    if (this.audioTrack !== null) {
      this.audioTrack.enabled = !muted;
    }
  }

  private async renegotiateOutbound(audioOnly: boolean): Promise<boolean> {
    if (
      this.pc === null ||
      this.pc.signalingState !== "stable" ||
      !this.callbacks.onRenegotiationOffer
    ) {
      return false;
    }
    pinHardwareCodecs(this.pc);
    const offer = await this.pc.createOffer();
    await this.pc.setLocalDescription(offer);
    await waitForIceGathering(this.pc);
    const sdp = this.pc.localDescription?.sdp ?? offer.sdp ?? "";
    if (sdp.length === 0) {
      await this.pc.setLocalDescription({ type: "rollback" }).catch(() => {});
      return false;
    }
    const ok = await this.callbacks.onRenegotiationOffer(sdp, audioOnly).catch(() => false);
    if (!ok) {
      await this.pc.setLocalDescription({ type: "rollback" }).catch(() => {});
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
    const spec =
      this.currentPreset === "audio"
        ? CALL_QUALITY_PRESETS.balanced
        : CALL_QUALITY_PRESETS[this.currentPreset];
    let capturedTrack: MediaStreamTrack | null = null;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          width: { ideal: spec.width, max: spec.width },
          height: { ideal: spec.height, max: spec.height },
          frameRate: { ideal: spec.maxFramerate, max: spec.maxFramerate },
          ...(videoDeviceId ? { deviceId: { exact: videoDeviceId } } : {}),
        },
      });
      if (gen !== this.sessionGeneration || cameraReq !== this.cameraRequestGeneration) {
        stopMediaStream(stream);
        return false;
      }
      const track = stream.getVideoTracks()[0] ?? null;
      if (track === null) {
        stopMediaStream(stream);
        return false;
      }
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
      capturedTrack = track;
      if (this.screenTrack !== null && this.screenTrack !== track) {
        this.screenTrack.stop();
      }
      track.addEventListener("ended", () => {
        if (this.screenTrack !== track) return;
        this.screenTrack = null;
        if (this.videoSender !== null) {
          void this.videoSender.replaceTrack(this.cameraTrack).catch(() => {});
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
        const params = this.videoSender.getParameters();
        const encoding = params.encodings[0] ?? {};
        params.encodings = [{ ...encoding, maxFramerate: 15, maxBitrate: 1_500_000 }];
        await this.videoSender.setParameters(params).catch(() => {});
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
      try {
        const params = this.videoSender.getParameters();
        const first = params.encodings[0] ?? {};
        params.encodings = [
          {
            ...first,
            maxBitrate: spec.maxBitrateBps,
            maxFramerate: spec.maxFramerate,
          },
        ];
        await this.videoSender.setParameters(params);
      } catch {}
    }
    return this.cameraTrack !== null;
  }

  private startMonitoring(): void {
    if (!this.visibilityBound && typeof document !== "undefined") {
      document.addEventListener("visibilitychange", this.handleVisibilityChange);
      this.visibilityBound = true;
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
    this.cameraRequestGeneration += 1;
    this.screenRequestGeneration += 1;
    if (this.statsTimer !== null) {
      window.clearInterval(this.statsTimer);
      this.statsTimer = null;
    }
    if (this.visibilityBound && typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", this.handleVisibilityChange);
      this.visibilityBound = false;
    }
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
