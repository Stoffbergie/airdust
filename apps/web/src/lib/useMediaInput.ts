import { useEffect, useRef, useState } from "react";

export type MediaKind = "camera" | "microphone";

/** Why a camera or microphone did not come on, or went off by itself. */
export type MediaProblem = "blocked" | "missing" | "busy" | "failed";

export interface MediaInput {
  readonly status: "off" | "asking" | "on";
  readonly stream?: MediaStream;
  readonly problem?: MediaProblem;
}

const PROBLEMS: Readonly<Record<string, MediaProblem>> = {
  NotAllowedError: "blocked",
  SecurityError: "blocked",
  NotFoundError: "missing",
  OverconstrainedError: "missing",
  NotReadableError: "busy",
  AbortError: "busy",
};

function findProblem(error: unknown): MediaProblem {
  return (error instanceof Error ? PROBLEMS[error.name] : undefined) ?? "failed";
}

function requestStream(kind: MediaKind, deviceId: string | undefined): Promise<MediaStream> {
  const device = deviceId === undefined ? {} : { deviceId: { exact: deviceId } };
  return navigator.mediaDevices.getUserMedia(
    kind === "camera"
      ? { video: { ...device, width: { ideal: 1280 }, height: { ideal: 720 } } }
      : { audio: device },
  );
}

/** Devices only have a name once the app may use them, so whoever lists them reads them again. */
function announceDevices(): void {
  navigator.mediaDevices.dispatchEvent(new Event("devicechange"));
}

function stopStream(stream: MediaStream | undefined): void {
  for (const track of stream?.getTracks() ?? []) track.stop();
}

/**
 * A camera or microphone that is off until `turnOn`, which may make the system ask for permission.
 * So it is only called for a click. Whatever comes on goes off again with the screen.
 */
export function useMediaInput(kind: MediaKind) {
  const [input, setInput] = useState<MediaInput>({ status: "off" });
  const [deviceId, setDeviceId] = useState<string>();
  const held = useRef<{ request: number; stream?: MediaStream | undefined }>({ request: 0 });

  /** Lets go of what is on, and of what was asked for and may still come. */
  function release(): number {
    stopStream(held.current.stream);
    held.current = { request: held.current.request + 1 };
    return held.current.request;
  }

  function turnOff(problem?: MediaProblem): void {
    release();
    if (problem === "missing") setDeviceId(undefined);
    setInput(problem === undefined ? { status: "off" } : { status: "off", problem });
  }

  async function turnOn(wantedId = deviceId): Promise<void> {
    const request = release();
    setInput({ status: "asking" });
    try {
      const stream = await requestStream(kind, wantedId);
      if (held.current.request !== request) {
        stopStream(stream);
        return;
      }
      held.current = { request, stream };
      const [track] = stream.getTracks();
      track?.addEventListener("ended", () => {
        if (held.current.request === request) turnOff("missing");
      });
      setDeviceId(track?.getSettings().deviceId ?? wantedId);
      setInput({ status: "on", stream });
      announceDevices();
    } catch (error) {
      if (held.current.request === request) turnOff(findProblem(error));
    }
  }

  function choose(nextId: string): void {
    setDeviceId(nextId);
    if (input.status !== "off") void turnOn(nextId);
  }

  useEffect(
    () => () => {
      stopStream(held.current.stream);
      held.current = { request: held.current.request + 1 };
    },
    [],
  );

  return { input, deviceId, turnOn: () => turnOn(), turnOff: () => turnOff(), choose };
}
