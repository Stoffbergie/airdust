import { useEffect, useState } from "react";

export interface CallDevice {
  readonly id: string;
  readonly name: string;
}

/** The devices of one kind, and the one the system uses when none is chosen. */
export interface CallDevices {
  readonly choices: ReadonlyArray<CallDevice>;
  readonly usual: CallDevice | undefined;
}

type DeviceKind = MediaDeviceInfo["kind"];

const NO_DEVICES: Readonly<Record<DeviceKind, CallDevices>> = {
  audioinput: { choices: [], usual: undefined },
  videoinput: { choices: [], usual: undefined },
  audiooutput: { choices: [], usual: undefined },
};

const STAND_INS = new Set(["default", "communications"]);
const HARDWARE_NOTE_RE = / \((?:built-in|[\da-f]{4}:[\da-f]{4})\)$/i;

function nameDevice(label: string): string {
  return label.replace(/^default - /i, "").replace(HARDWARE_NOTE_RE, "");
}

/** Devices have no name and no id until the app may use them, and then there is nothing to choose. */
function listKind(devices: ReadonlyArray<MediaDeviceInfo>, kind: DeviceKind): CallDevices {
  const named = devices.filter((device) => device.kind === kind && device.label !== "");
  const real = named.filter((device) => !STAND_INS.has(device.deviceId));
  const choices = real.map((device) => ({ id: device.deviceId, name: nameDevice(device.label) }));
  const fallback = named.find((device) => device.deviceId === "default");
  const fallbackName = nameDevice(fallback?.label ?? "");
  const byGroup =
    fallback !== undefined && fallback.groupId !== ""
      ? real.find(
          (device) =>
            device.groupId === fallback.groupId && nameDevice(device.label) === fallbackName,
        )
      : undefined;
  const matchingName = choices.filter((choice) => choice.name === fallbackName);
  const usual =
    (byGroup === undefined
      ? undefined
      : choices.find((choice) => choice.id === byGroup.deviceId)) ??
    (matchingName.length === 1 ? matchingName[0] : undefined);
  return { choices, usual: usual ?? choices[0] };
}

/** The cameras, microphones and speakers there are. Reading them never asks for permission. */
export function useCallDevices(): Readonly<Record<DeviceKind, CallDevices>> {
  const [found, setFound] = useState(NO_DEVICES);
  useEffect(() => {
    const { mediaDevices } = navigator;
    if (mediaDevices === undefined) return;
    let isCurrent = true;
    const show = (devices: ReadonlyArray<MediaDeviceInfo>) => {
      if (!isCurrent) return;
      setFound({
        audioinput: listKind(devices, "audioinput"),
        videoinput: listKind(devices, "videoinput"),
        audiooutput: listKind(devices, "audiooutput"),
      });
    };
    const read = () => {
      mediaDevices.enumerateDevices().then(show, () => show([]));
    };
    read();
    mediaDevices.addEventListener("devicechange", read);
    return () => {
      isCurrent = false;
      mediaDevices.removeEventListener("devicechange", read);
    };
  }, []);
  return found;
}
