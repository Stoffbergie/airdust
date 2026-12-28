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

/** One of the round buttons. A loud one stands out, for what is worth to know during a call. */
function DeviceButton(props: {
  readonly label: string;
  readonly icon: LucideIcon;
  readonly isLoud: boolean;
  readonly isSmall: boolean;
  readonly onClick: () => void;
}) {
  const { label, icon: Icon, isLoud, isSmall, onClick } = props;
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className={`airdust-press flex shrink-0 cursor-pointer items-center justify-center rounded-full ${
        isSmall ? "h-8 w-8" : "h-[46px] w-[46px]"
      } ${isLoud ? "bg-ink text-[var(--sheet-canvas)] hover:bg-ink/85" : "bg-soft text-ink hover:bg-soft-strong"}`}
    >
      <Icon size={isSmall ? 16 : 20} strokeWidth={1.7} aria-hidden="true" />
    </button>
  );
}

/** Mutes, shows and leaves. `isSmall` is for the bar, where a camera and screen only go off. */
export function CallButtons(props: { readonly call: LiveCall; readonly isSmall?: boolean }) {
  const { call, isSmall = false } = props;
  const { isMicrophoneOn, camera, screen, request } = call;
  const hasPictures = request.isSoundOnly !== true;
  return (
    <>
      <DeviceButton
        label={isMicrophoneOn ? "Mute" : "Unmute"}
        icon={isMicrophoneOn ? Mic : MicOff}
        isLoud={!isMicrophoneOn}
        isSmall={isSmall}
        onClick={toggleMicrophone}
      />
      {hasPictures && (camera.isOn || !isSmall) && (
        <DeviceButton
          label={camera.isOn ? "Turn camera off" : "Turn camera on"}
          icon={camera.isOn ? Video : VideoOff}
          isLoud={false}
          isSmall={isSmall}
          onClick={toggleCamera}
        />
      )}
      {(screen.isOn || !isSmall) && (
        <DeviceButton
          label={screen.isOn ? "Stop sharing" : "Share screen"}
          icon={screen.isOn ? ScreenShareOff : ScreenShare}
          isLoud={screen.isOn}
          isSmall={isSmall}
          onClick={toggleScreen}
        />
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
