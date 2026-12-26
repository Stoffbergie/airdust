import { Mic, type LucideIcon, UserRound, Video } from "lucide-react";
import { useEffect, useRef } from "react";

import type { useMediaInput } from "../lib/useMediaInput.ts";
import type { CalendarEventItem } from "../lib/workspaceTypes.ts";
import { MicrophoneLevel } from "./MicrophoneLevel.tsx";
import { AvatarBadge } from "./ui/avatar-badge.tsx";

type MediaControl = ReturnType<typeof useMediaInput>;

function CameraPicture({ stream }: { readonly stream: MediaStream }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const video = videoRef.current;
    if (video === null) return;
    video.srcObject = stream;
    return () => {
      video.srcObject = null;
    };
  }, [stream]);
  return (
    <video
      ref={videoRef}
      autoPlay
      muted
      playsInline
      aria-label="Your camera"
      className="airdust-backdrop-enter absolute inset-0 h-full w-full -scale-x-100 object-cover"
    />
  );
}

function MediaButton(props: {
  readonly label: string;
  readonly Icon: LucideIcon;
  readonly control: MediaControl;
}) {
  const { label, Icon, control } = props;
  const isOn = control.input.status !== "off";
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={isOn}
      onClick={() => (isOn ? control.turnOff() : void control.turnOn())}
      className={`airdust-press relative flex h-[46px] w-[46px] cursor-pointer items-center justify-center rounded-full outline-offset-2 focus-visible:outline-2 focus-visible:outline-white ${
        isOn
          ? "bg-[rgb(18_18_20/0.62)] text-white backdrop-blur-[14px] hover:bg-[rgb(18_18_20/0.8)]"
          : "bg-white text-[#17181a] hover:bg-white/90"
      }`}
    >
      <Icon size={20} strokeWidth={1.7} aria-hidden="true" />
      {!isOn && (
        <span
          aria-hidden="true"
          className="absolute h-[2px] w-6 rotate-45 rounded-full bg-current shadow-[0_0_0_2px_#fff]"
        />
      )}
    </button>
  );
}

/** What the camera sees, with the buttons that turn the camera and the microphone on and off. */
export function CallPreview(props: {
  readonly camera: MediaControl;
  readonly microphone: MediaControl;
  readonly me: CalendarEventItem["attendees"][number] | undefined;
}) {
  const { camera, microphone, me } = props;
  const isAsking = camera.input.status === "asking";
  return (
    <div className="relative aspect-video max-h-[min(428px,calc(100vh-290px))] w-full max-w-[760px] overflow-hidden rounded-[22px] bg-[#17181a] shadow-[0_30px_70px_-34px_rgb(0_0_0/0.5)]">
      {camera.input.stream === undefined ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3.5 pb-8 text-[14px] text-[#c9cacd]">
          {me === undefined ? (
            <UserRound size={44} strokeWidth={1.7} aria-hidden="true" />
          ) : (
            <AvatarBadge initials={me.initials} tint={me.tint} avatarUrl={me.avatarUrl} size="xl" />
          )}
          <span role="status">{isAsking ? "Turning the camera on…" : "Camera is off"}</span>
        </div>
      ) : (
        <CameraPicture stream={camera.input.stream} />
      )}
      {microphone.input.stream !== undefined && (
        <MicrophoneLevel stream={microphone.input.stream} />
      )}
      <div className="absolute inset-x-0 bottom-[18px] flex justify-center gap-2.5">
        <MediaButton label="Microphone" Icon={Mic} control={microphone} />
        <MediaButton label="Camera" Icon={Video} control={camera} />
      </div>
    </div>
  );
}
