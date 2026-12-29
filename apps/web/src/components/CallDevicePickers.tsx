import { Mic, Video, Volume2 } from "lucide-react";
import { useEffect } from "react";

import { playTestTone, stopTestTone } from "../lib/playTestTone.ts";
import { useCallDevices } from "../lib/useCallDevices.ts";
import type { useMediaInput } from "../lib/useMediaInput.ts";
import { CallDevicePicker } from "./CallDevicePicker.tsx";

type MediaControl = ReturnType<typeof useMediaInput>;

/** Chooses the microphone and camera to try, and the speaker, which then plays a short tone. */
export function CallDevicePickers(props: {
  readonly camera: MediaControl;
  readonly microphone: MediaControl;
  readonly speakerId: string | undefined;
  readonly onChooseSpeaker: (speakerId: string) => void;
}) {
  const { camera, microphone, speakerId, onChooseSpeaker } = props;
  const devices = useCallDevices();
  useEffect(() => () => stopTestTone(), []);
  return (
    <div className="-ml-[11px] flex min-w-0 gap-1">
      <CallDevicePicker
        label="Microphone"
        kind="Microphone"
        Icon={Mic}
        devices={devices.audioinput}
        chosenId={microphone.deviceId}
        emptyText="Turn the microphone on to choose"
        onChoose={(device) => microphone.choose(device.id)}
      />
      <CallDevicePicker
        label="Camera"
        kind="Camera"
        Icon={Video}
        devices={devices.videoinput}
        chosenId={camera.deviceId}
        emptyText="Turn the camera on to choose"
        onChoose={(device) => camera.choose(device.id)}
      />
      <CallDevicePicker
        label="Speaker"
        kind="Speaker"
        Icon={Volume2}
        devices={devices.audiooutput}
        chosenId={speakerId}
        emptyText="Turn the microphone on to choose"
        reselect
        onChoose={(device) => {
          onChooseSpeaker(device.id);
          void playTestTone(device.id).catch(() => {
            void 0;
          });
        }}
      />
    </div>
  );
}
