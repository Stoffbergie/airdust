const CALL_DEVICES_STORAGE_KEY = "teamdust.call.devices";

export interface CallMediaDeviceOption {
  readonly deviceId: string;
  readonly label: string;
}

export interface CallMediaDevices {
  readonly microphones: ReadonlyArray<CallMediaDeviceOption>;
  readonly speakers: ReadonlyArray<CallMediaDeviceOption>;
  readonly cameras: ReadonlyArray<CallMediaDeviceOption>;
}

export interface CallDeviceSelection {
  readonly audioInputId: string | null;
  readonly audioOutputId: string | null;
  readonly videoInputId: string | null;
}

export const EMPTY_CALL_DEVICES: CallMediaDevices = {
  microphones: [],
  speakers: [],
  cameras: [],
};

export const DEFAULT_CALL_DEVICE_SELECTION: CallDeviceSelection = {
  audioInputId: null,
  audioOutputId: null,
  videoInputId: null,
};

export function loadCallDeviceSelection(): CallDeviceSelection {
  if (typeof window === "undefined") return DEFAULT_CALL_DEVICE_SELECTION;
  try {
    const raw = window.localStorage.getItem(CALL_DEVICES_STORAGE_KEY);
    if (!raw) return DEFAULT_CALL_DEVICE_SELECTION;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return {
      audioInputId:
        typeof parsed.audioInputId === "string" && parsed.audioInputId.length > 0
          ? parsed.audioInputId
          : null,
      audioOutputId:
        typeof parsed.audioOutputId === "string" && parsed.audioOutputId.length > 0
          ? parsed.audioOutputId
          : null,
      videoInputId:
        typeof parsed.videoInputId === "string" && parsed.videoInputId.length > 0
          ? parsed.videoInputId
          : null,
    };
  } catch {
    return DEFAULT_CALL_DEVICE_SELECTION;
  }
}

export function saveCallDeviceSelection(selection: CallDeviceSelection): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(CALL_DEVICES_STORAGE_KEY, JSON.stringify(selection));
  } catch {}
}

export function resolveAvailableDeviceId(
  preferredId: string | null,
  options: ReadonlyArray<CallMediaDeviceOption>,
): string | null {
  if (preferredId === null) return null;
  return options.some((item) => item.deviceId === preferredId) ? preferredId : null;
}

export async function enumerateCallDevices(): Promise<CallMediaDevices> {
  if (typeof navigator === "undefined" || !navigator.mediaDevices?.enumerateDevices) {
    return EMPTY_CALL_DEVICES;
  }
  try {
    const all = await navigator.mediaDevices.enumerateDevices();
    const microphones: Array<CallMediaDeviceOption> = [];
    const speakers: Array<CallMediaDeviceOption> = [];
    const cameras: Array<CallMediaDeviceOption> = [];
    const seenMic = new Set<string>();
    const seenSpeaker = new Set<string>();
    const seenCamera = new Set<string>();

    for (const device of all) {
      if (!device.deviceId) continue;
      if (device.kind === "audioinput") {
        if (seenMic.has(device.deviceId)) continue;
        seenMic.add(device.deviceId);
        microphones.push({
          deviceId: device.deviceId,
          label: device.label.trim() || `Microphone ${microphones.length + 1}`,
        });
      } else if (device.kind === "audiooutput") {
        if (seenSpeaker.has(device.deviceId)) continue;
        seenSpeaker.add(device.deviceId);
        speakers.push({
          deviceId: device.deviceId,
          label: device.label.trim() || `Speaker ${speakers.length + 1}`,
        });
      } else if (device.kind === "videoinput") {
        if (seenCamera.has(device.deviceId)) continue;
        seenCamera.add(device.deviceId);
        cameras.push({
          deviceId: device.deviceId,
          label: device.label.trim() || `Camera ${cameras.length + 1}`,
        });
      }
    }

    return { microphones, speakers, cameras };
  } catch {
    return EMPTY_CALL_DEVICES;
  }
}

export async function applyAudioSinkId(
  element: HTMLAudioElement,
  sinkId: string | null,
): Promise<void> {
  const sinkable = element as HTMLAudioElement & {
    setSinkId?: (id: string) => Promise<void>;
  };
  if (typeof sinkable.setSinkId !== "function") return;
  await sinkable.setSinkId(sinkId ?? "").catch(() => {});
}

export function createMicLevelMonitor(
  stream: MediaStream,
  onLevel: (level: number) => void,
  intervalMs = 80,
): () => void {
  if (typeof window === "undefined") return () => {};
  const AudioCtx =
    window.AudioContext ??
    (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return () => {};

  let context: AudioContext | null = null;
  let source: MediaStreamAudioSourceNode | null = null;
  let analyser: AnalyserNode | null = null;
  let timer: number | null = null;
  let stopped = false;

  try {
    context = new AudioCtx();
    source = context.createMediaStreamSource(stream);
    analyser = context.createAnalyser();
    analyser.fftSize = 256;
    source.connect(analyser);
    const buffer = new Uint8Array(analyser.fftSize);
    if (context.state === "suspended") {
      void context.resume().catch(() => {});
    }

    timer = window.setInterval(() => {
      if (stopped || analyser === null) return;
      analyser.getByteTimeDomainData(buffer);
      let sumSquares = 0;
      for (const sample of buffer) {
        const centered = (sample - 128) / 128;
        sumSquares += centered * centered;
      }
      const rms = Math.sqrt(sumSquares / buffer.length);
      onLevel(Math.min(1, rms * 3.2));
    }, intervalMs);
  } catch {
    onLevel(0);
  }

  return () => {
    stopped = true;
    if (timer !== null) {
      window.clearInterval(timer);
      timer = null;
    }
    if (source !== null) {
      try {
        source.disconnect();
      } catch {}
      source = null;
    }
    if (analyser !== null) {
      try {
        analyser.disconnect();
      } catch {}
      analyser = null;
    }
    if (context !== null) {
      void context.close().catch(() => {});
      context = null;
    }
  };
}
