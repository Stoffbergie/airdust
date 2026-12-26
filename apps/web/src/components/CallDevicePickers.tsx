import { ChevronDown, type LucideIcon, Mic, Video, Volume2 } from "lucide-react";
import { useEffect, useState } from "react";

import { playTestTone, stopTestTone } from "../lib/playTestTone.ts";
import { type CallDevice, type CallDevices, useCallDevices } from "../lib/useCallDevices.ts";
import type { useMediaInput } from "../lib/useMediaInput.ts";
import type { MenuEntry } from "./ui/menu-entry.tsx";
import { PopMenu } from "./ui/pop-menu.tsx";

type MediaControl = ReturnType<typeof useMediaInput>;

function DevicePicker(props: {
  readonly label: string;
  readonly Icon: LucideIcon;
  readonly devices: CallDevices;
  readonly chosenId: string | undefined;
  /** Shown when the system does not say which devices there are. */
  readonly emptyText: string;
  readonly reselect?: boolean;
  readonly onChoose: (device: CallDevice) => void;
}) {
  const { label, Icon, devices, onChoose, reselect = false } = props;
  const { choices, usual } = devices;
  const chosen = choices.find((choice) => choice.id === props.chosenId) ?? usual;
  const entries: ReadonlyArray<MenuEntry> =
    choices.length === 0
      ? [{ type: "label", id: "empty", label: props.emptyText }]
      : choices.map((choice) => ({
          type: "item",
          id: choice.id,
          label: choice.name,
          isChosen: choice.id === chosen?.id,
          onSelect: () => onChoose(choice),
        }));
  return (
    <PopMenu
      label={label}
      side="top"
      align="start"
      widthClass="w-[250px]"
      reselect={reselect}
      items={entries}
      trigger={
        <button
          type="button"
          aria-label={chosen === undefined ? label : `${label}: ${chosen.name}`}
          className="airdust-press flex h-[34px] max-w-[190px] min-w-0 cursor-pointer items-center gap-2 rounded-[10px] px-[11px] text-[13px] font-medium text-ink-secondary hover:bg-soft aria-expanded:bg-soft"
        >
          <Icon size={16} strokeWidth={1.7} aria-hidden="true" className="shrink-0" />
          <span className="truncate">{chosen?.name ?? label}</span>
          <ChevronDown size={12} strokeWidth={2.4} aria-hidden="true" className="shrink-0" />
        </button>
      }
    />
  );
}

/** Chooses the microphone and camera to try, and the speaker, which then plays a short tone. */
export function CallDevicePickers(props: {
  readonly camera: MediaControl;
  readonly microphone: MediaControl;
}) {
  const { camera, microphone } = props;
  const devices = useCallDevices();
  const [speakerId, setSpeakerId] = useState<string>();
  useEffect(() => () => stopTestTone(), []);
  return (
    <div className="-ml-[11px] flex min-w-0 gap-1">
      <DevicePicker
        label="Microphone"
        Icon={Mic}
        devices={devices.audioinput}
        chosenId={microphone.deviceId}
        emptyText="Turn the microphone on to choose"
        onChoose={(device) => microphone.choose(device.id)}
      />
      <DevicePicker
        label="Camera"
        Icon={Video}
        devices={devices.videoinput}
        chosenId={camera.deviceId}
        emptyText="Turn the camera on to choose"
        onChoose={(device) => camera.choose(device.id)}
      />
      <DevicePicker
        label="Speaker"
        Icon={Volume2}
        devices={devices.audiooutput}
        chosenId={speakerId}
        emptyText="Turn the microphone on to choose"
        reselect
        onChoose={(device) => {
          setSpeakerId(device.id);
          void playTestTone(device.id).catch(() => {
            void 0;
          });
        }}
      />
    </div>
  );
}
