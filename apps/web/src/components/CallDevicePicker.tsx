import { ChevronDown, type LucideIcon } from "lucide-react";

import type { CallDeviceKind } from "../lib/calls/CallConnection.ts";
import type { CallDevice, CallDevices } from "../lib/useCallDevices.ts";
import { DeviceIcon } from "./calls/DeviceIcon.tsx";
import type { MenuEntry } from "./ui/menu-entry.tsx";
import { PopMenu } from "./ui/pop-menu.tsx";

/** One choice under the picture before a call: a device, or whom to join as. */
export function CallDevicePicker(props: {
  readonly label: string;
  /** Absent for a choice that is not a device. */
  readonly kind?: CallDeviceKind;
  readonly Icon: LucideIcon;
  readonly devices: CallDevices;
  readonly chosenId: string | undefined;
  /** Shown when the system does not say which devices there are. */
  readonly emptyText?: string;
  readonly reselect?: boolean;
  /** Shows a long name whole. */
  readonly isWide?: boolean;
  /** Stands out while nothing goes on without a choice. */
  readonly isUnanswered?: boolean;
  readonly onChoose: (device: CallDevice) => void;
}) {
  const { label, kind, Icon, devices, onChoose, reselect = false } = props;
  const { choices, usual } = devices;
  const chosen = choices.find((choice) => choice.id === props.chosenId) ?? usual;
  const entries: ReadonlyArray<MenuEntry> =
    choices.length === 0
      ? [{ type: "label", id: "empty", label: props.emptyText ?? label }]
      : choices.map((choice) => ({
          type: "item",
          id: choice.id,
          label: choice.name,
          icon: kind === undefined ? undefined : <DeviceIcon kind={kind} name={choice.name} />,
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
          className={`airdust-press flex h-[34px] min-w-0 cursor-pointer items-center gap-2 rounded-[10px] px-[11px] text-[13px] font-medium aria-expanded:bg-soft ${props.isWide === true ? "max-w-full" : "max-w-[190px]"} ${props.isUnanswered === true ? "bg-soft text-ink hover:bg-ink/10" : "text-ink-secondary hover:bg-soft"}`}
        >
          <Icon size={16} strokeWidth={1.7} aria-hidden="true" className="shrink-0" />
          <span className="truncate">{chosen?.name ?? label}</span>
          <ChevronDown size={12} strokeWidth={2.4} aria-hidden="true" className="shrink-0" />
        </button>
      }
    />
  );
}
