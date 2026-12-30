import { Settings2 } from "lucide-react";

import type { CallDeviceKind } from "../../lib/calls/CallConnection.ts";
import type { LiveCall } from "../../lib/calls/callState.ts";
import { chooseDevice } from "../../lib/calls/liveCall.ts";
import { type CallDevices, useCallDevices } from "../../lib/useCallDevices.ts";
import { IconButton } from "../ui/icon-button.tsx";
import type { MenuEntry } from "../ui/menu-entry.tsx";
import { PopMenu } from "../ui/pop-menu.tsx";
import { DeviceIcon } from "./DeviceIcon.tsx";

function listEntries(
  kind: CallDeviceKind,
  { choices, usual }: CallDevices,
  chosenId: string | undefined,
): ReadonlyArray<MenuEntry> {
  if (choices.length === 0) return [];
  const chosen = choices.find(({ id }) => id === chosenId) ?? usual;
  return [
    { type: "label", id: kind, label: kind },
    ...choices.map(({ id, name }) => ({
      type: "item" as const,
      id: `${kind} ${id}`,
      label: name,
      icon: <DeviceIcon kind={kind} name={name} />,
      isChosen: id === chosen?.id,
      onSelect: () => void chooseDevice({ kind, deviceId: id }),
    })),
  ];
}

/** Changes the microphone, camera or speaker while the call goes on. */
export function CallDeviceMenu({ call }: { readonly call: LiveCall }) {
  const { microphoneId, cameraId, speakerId } = call.request;
  const { audioinput, videoinput, audiooutput } = useCallDevices();
  const entries = [
    ...listEntries("Microphone", audioinput, microphoneId),
    ...listEntries("Camera", videoinput, cameraId),
    ...listEntries("Speaker", audiooutput, speakerId),
  ];
  const nothing: MenuEntry = {
    type: "label",
    id: "nothing",
    label: "Turn the microphone or camera on to choose",
  };
  return (
    <PopMenu
      label="Devices"
      widthClass="w-[280px]"
      items={entries.length === 0 ? [nothing] : entries}
      trigger={
        <IconButton label="Devices">
          <Settings2 size={16} strokeWidth={1.8} aria-hidden="true" />
        </IconButton>
      }
    />
  );
}
