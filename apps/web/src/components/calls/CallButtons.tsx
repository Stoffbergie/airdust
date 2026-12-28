import { Mic, MicOff, PhoneOff } from "lucide-react";

import { leaveCall, type LiveCall, toggleMicrophone } from "../../lib/calls/liveCall.ts";

/** Mutes and leaves the call. `isSmall` is for the bar, which has little room. */
export function CallButtons(props: { readonly call: LiveCall; readonly isSmall?: boolean }) {
  const { call, isSmall = false } = props;
  const { isMicrophoneOn } = call;
  const Icon = isMicrophoneOn ? Mic : MicOff;
  return (
    <>
      <button
        type="button"
        aria-label={isMicrophoneOn ? "Mute" : "Unmute"}
        onClick={toggleMicrophone}
        className={`airdust-press flex cursor-pointer items-center justify-center rounded-full ${
          isSmall ? "h-8 w-8" : "h-[46px] w-[46px]"
        } ${isMicrophoneOn ? "bg-soft text-ink hover:bg-soft-strong" : "bg-ink text-[var(--sheet-canvas)] hover:bg-ink/85"}`}
      >
        <Icon size={isSmall ? 16 : 20} strokeWidth={1.7} aria-hidden="true" />
      </button>
      <button
        type="button"
        onClick={leaveCall}
        className={`airdust-press flex cursor-pointer items-center gap-2 rounded-full bg-[var(--danger-bg)] font-semibold text-white hover:bg-[color-mix(in_oklab,var(--danger-bg)_90%,black)] ${
          isSmall ? "h-8 flex-1 justify-center text-[13px]" : "h-[46px] px-6 text-[15px]"
        }`}
      >
        <PhoneOff size={isSmall ? 15 : 19} strokeWidth={1.7} aria-hidden="true" />
        Leave
      </button>
    </>
  );
}
