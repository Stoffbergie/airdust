import { useEffect, useRef } from "react";

import { AvatarBadge } from "../../../ui/icons/avatar-badge.tsx";
import { Icon, type IconName } from "../../../ui/icons/icon.tsx";
import type { CalendarEventItem } from "../../../workspace/workspaceTypes.ts";
import { MicrophoneLevel } from "./MicrophoneLevel.tsx";
import type { useMediaInput } from "./useMediaInput.ts";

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
  readonly onIcon: IconName;
  readonly offIcon: IconName;
  readonly control: MediaControl;
}) {
  const { label, onIcon, offIcon, control } = props;
  const isOn = control.input.status !== "off";
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={isOn}
      onClick={() => (isOn ? control.turnOff() : void control.turnOn())}
      className={`airdust-press relative flex h-[46px] w-[46px] cursor-pointer items-center justify-center rounded-full outline-offset-2 focus-visible:outline-2 focus-visible:outline-white ${
        isOn
          ? "bg-white text-[#17181a] hover:bg-white/90"
          : "bg-[rgb(60_60_64/0.76)] text-white backdrop-blur-[14px] hover:bg-[rgb(78_78_82/0.86)]"
      }`}
    >
      <Icon name={isOn ? onIcon : offIcon} size="large" />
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
            <span className="h-11 w-11">
              <Icon name="user" size="fit" />
            </span>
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
        <MediaButton label="Microphone" onIcon="mic" offIcon="mic-off" control={microphone} />
        <MediaButton label="Camera" onIcon="video" offIcon="video-off" control={camera} />
      </div>
    </div>
  );
}
