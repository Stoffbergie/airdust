import {
  type LucideIcon,
  Mic,
  MicOff,
  PhoneOff,
  ScreenShare,
  ScreenShareOff,
  Video,
  VideoOff,
} from "lucide-react";

import {
  leaveCall,
  type LiveCall,
  toggleCamera,
  toggleMicrophone,
  toggleScreen,
} from "../../lib/calls/liveCall.ts";
import { canShareScreen } from "../../lib/desktopHost.ts";

/** One of the round buttons. A loud one stands out, for what is worth to know during a call. */
function DeviceButton(props: {
  readonly label: string;
  readonly icon: LucideIcon;
  readonly isLoud: boolean;
  readonly isSmall: boolean;
  readonly isDisabled?: boolean;
  readonly onClick: () => void;
}) {
  const { label, icon: Icon, isLoud, isSmall, isDisabled = false, onClick } = props;
  return (
    <button
      type="button"
      aria-label={label}
      disabled={isDisabled}
      onClick={onClick}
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

/** Nothing can be shared before this side is in the call, where nobody would see it. */
function ScreenButton({ call, isSmall = false }: ButtonsProps) {
  const { isOn } = call.screen;
  if (!canShareScreen() || (isSmall && !isOn)) return null;
  return (
    <DeviceButton
      label={isOn ? "Stop sharing" : "Share screen"}
      icon={isOn ? ScreenShareOff : ScreenShare}
      isLoud={isOn}
      isSmall={isSmall}
      isDisabled={!isOn && call.status !== "joined"}
      onClick={toggleScreen}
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
