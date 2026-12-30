import {
  AppWindow,
  type LucideIcon,
  Mic,
  MicOff,
  Monitor,
  PhoneOff,
  ScreenShare,
  ScreenShareOff,
  Video,
  VideoOff,
} from "lucide-react";
import type { ComponentProps } from "react";

import type { LiveCall } from "../../lib/calls/callState.ts";
import {
  leaveCall,
  shareScreen,
  stopSharing,
  toggleCamera,
  toggleMicrophone,
} from "../../lib/calls/liveCall.ts";
import { canShareScreen } from "../../lib/desktopHost.ts";
import type { MenuEntry } from "../ui/menu-entry.tsx";
import { PopMenu } from "../ui/pop-menu.tsx";

interface DeviceButtonProps extends Omit<ComponentProps<"button">, "aria-label" | "className"> {
  readonly label: string;
  readonly icon: LucideIcon;
  readonly isLoud: boolean;
  readonly isSmall: boolean;
}

/**
 * One of the round buttons. A loud one stands out, for what is worth to know during a call. It can
 * be the trigger of a `PopMenu`.
 */
function DeviceButton({ label, icon: Icon, isLoud, isSmall, ...button }: DeviceButtonProps) {
  return (
    <button
      type="button"
      {...button}
      aria-label={label}
      className={`airdust-press flex shrink-0 cursor-pointer items-center justify-center rounded-full disabled:cursor-default disabled:opacity-40 ${
        isSmall ? "h-8 w-8" : "h-[46px] w-[46px]"
      } ${isLoud ? "bg-ink text-[var(--sheet-canvas)] hover:bg-ink/85" : "bg-soft text-ink hover:bg-soft-strong"}`}
    >
      <Icon size={isSmall ? 16 : 20} strokeWidth={1.7} aria-hidden="true" />
    </button>
  );
}

interface ButtonsProps {
  readonly call: LiveCall;
  readonly isSmall?: boolean;
}

function CameraButton({ call, isSmall = false }: ButtonsProps) {
  const { isOn } = call.camera;
  if (isSmall && !isOn) return null;
  return (
    <DeviceButton
      label={isOn ? "Turn camera off" : "Turn camera on"}
      icon={isOn ? Video : VideoOff}
      isLoud={false}
      isSmall={isSmall}
      onClick={toggleCamera}
    />
  );
}

const SHARED_THINGS: ReadonlyArray<MenuEntry> = [
  {
    type: "item",
    id: "window",
    label: "A window",
    icon: <AppWindow size={16} strokeWidth={1.7} aria-hidden="true" />,
    onSelect: () => shareScreen("window"),
  },
  {
    type: "item",
    id: "screen",
    label: "Entire screen",
    icon: <Monitor size={16} strokeWidth={1.7} aria-hidden="true" />,
    onSelect: () => shareScreen("screen"),
  },
];

/** Nothing can be shared before this side is in the call, where nobody would see it. */
function ScreenButton({ call, isSmall = false }: ButtonsProps) {
  const { isOn } = call.screen;
  if (isOn) {
    return (
      <DeviceButton
        label="Stop sharing"
        icon={ScreenShareOff}
        isLoud
        isSmall={isSmall}
        onClick={stopSharing}
      />
    );
  }
  if (!canShareScreen() || isSmall) return null;
  return (
    <PopMenu
      label="Share screen"
      side="top"
      widthClass="w-[190px]"
      items={SHARED_THINGS}
      trigger={
        <DeviceButton
          label="Share screen"
          icon={ScreenShare}
          isLoud={false}
          isSmall={false}
          disabled={call.status !== "joined"}
        />
      }
    />
  );
}

/** Mutes, shows and leaves. `isSmall` is for the bar, where a camera and screen only go off. */
export function CallButtons({ call, isSmall = false }: ButtonsProps) {
  const { isMicrophoneOn, screen, request } = call;
  return (
    <>
      <DeviceButton
        label={isMicrophoneOn ? "Mute" : "Unmute"}
        icon={isMicrophoneOn ? Mic : MicOff}
        isLoud={!isMicrophoneOn}
        isSmall={isSmall}
        onClick={toggleMicrophone}
      />
      {request.isSoundOnly !== true && (
        <>
          <CameraButton call={call} isSmall={isSmall} />
          <ScreenButton call={call} isSmall={isSmall} />
        </>
      )}
      <button
        type="button"
        onClick={leaveCall}
        className={`airdust-press flex cursor-pointer items-center gap-2 rounded-full bg-[var(--danger-bg)] font-semibold text-white hover:bg-[color-mix(in_oklab,var(--danger-bg)_90%,black)] ${
          isSmall ? "h-8 flex-1 justify-center text-[13px]" : "h-[46px] px-6 text-[15px]"
        }`}
      >
        {!(isSmall && screen.isOn) && (
          <PhoneOff size={isSmall ? 15 : 19} strokeWidth={1.7} aria-hidden="true" />
        )}
        Leave
      </button>
    </>
  );
}
