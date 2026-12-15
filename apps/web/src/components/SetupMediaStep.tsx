import { ArrowUpRightIcon, MicIcon, VideoIcon } from "lucide-react";

import type { DesktopMediaAccess } from "@teamdust/contracts";

import { Button } from "./ui/button.tsx";
import {
  GateItemIcon,
  GatePlate,
  GateRow,
  GateScreen,
  GateStatusCircle,
  type GateProgress,
} from "./ui/gate-screen.tsx";
import { ICON, SMALL_ICON } from "./ui/icons.tsx";

interface SetupMediaStepProps {
  readonly microphone: DesktopMediaAccess;
  readonly camera: DesktopMediaAccess;
  readonly requesting: "microphone" | "camera" | null;
  readonly progress: GateProgress | null;
  readonly onRequestMedia: (kind: "microphone" | "camera") => void;
  readonly onFinish: () => void;
}

function describeMediaStatus(status: DesktopMediaAccess, roleHint: string): string {
  if (status === "granted") return "Allowed";
  if (status === "denied" || status === "restricted") return "Blocked in System Settings";
  return roleHint;
}

function MediaRowControl({
  status,
  busy,
  label,
  onRequest,
}: {
  readonly status: DesktopMediaAccess;
  readonly busy: boolean;
  readonly label: string;
  readonly onRequest: () => void;
}) {
  if (status === "granted") {
    return <GateStatusCircle done label={`${label} allowed`} />;
  }
  const blocked = status === "denied" || status === "restricted";
  return (
    <div className="flex shrink-0 items-center gap-2.5">
      <Button tone="soft" size="small" disabled={busy} onClick={onRequest}>
        <span>{blocked ? "Settings" : "Allow"}</span>
        {blocked ? <ArrowUpRightIcon {...SMALL_ICON} aria-hidden="true" /> : null}
      </Button>
      <GateStatusCircle done={false} label={`${label} not yet allowed`} />
    </div>
  );
}

/** Optional once-off microphone and camera step so Teams calls work without surprise prompts. */
export function SetupMediaStep({
  microphone,
  camera,
  requesting,
  progress,
  onRequestMedia,
  onFinish,
}: SetupMediaStepProps) {
  const micGranted = microphone === "granted";
  const camGranted = camera === "granted";
  const allGranted = micGranted && camGranted;

  return (
    <GateScreen
      title="Microphone and camera"
      lead="Allow audio and video now so joining a Teams meeting works right away. You can skip this and allow it on your first call."
      progress={progress}
    >
      <GatePlate>
        <GateRow>
          <div className="flex min-w-0 items-center gap-2.5">
            <GateItemIcon>
              <MicIcon {...ICON} aria-hidden="true" />
            </GateItemIcon>
            <div className="flex min-w-0 flex-col">
              <span className="text-ui leading-[18px] font-medium text-fg">Microphone</span>
              <span className="mt-0.5 truncate text-meta text-muted">
                {describeMediaStatus(microphone, "Needed to speak in calls")}
              </span>
            </div>
          </div>
          <MediaRowControl
            status={microphone}
            busy={requesting === "microphone"}
            label="Microphone"
            onRequest={() => onRequestMedia("microphone")}
          />
        </GateRow>

        <GateRow>
          <div className="flex min-w-0 items-center gap-2.5">
            <GateItemIcon>
              <VideoIcon {...ICON} aria-hidden="true" />
            </GateItemIcon>
            <div className="flex min-w-0 flex-col">
              <span className="text-ui leading-[18px] font-medium text-fg">Camera</span>
              <span className="mt-0.5 truncate text-meta text-muted">
                {describeMediaStatus(camera, "Optional for video calls")}
              </span>
            </div>
          </div>
          <MediaRowControl
            status={camera}
            busy={requesting === "camera"}
            label="Camera"
            onRequest={() => onRequestMedia("camera")}
          />
        </GateRow>
      </GatePlate>

      <div className="mt-5 flex flex-wrap items-center gap-2">
        <Button tone="main" onClick={onFinish} data-continue="">
          {allGranted ? "Finish setup" : "Continue to Teamdust"}
        </Button>
      </div>
    </GateScreen>
  );
}
