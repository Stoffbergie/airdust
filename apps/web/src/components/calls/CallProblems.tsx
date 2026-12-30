import type { DeviceChoice, LiveCall } from "../../lib/calls/callState.ts";
import {
  chooseDevice,
  shareScreen,
  toggleCamera,
  toggleMicrophone,
} from "../../lib/calls/liveCall.ts";
import { describeProblem } from "../../lib/describeLobby.ts";
import { openDesktopSystemSettings } from "../../lib/desktopHost.ts";
import { ClashLine } from "../ui/clash-line.tsx";
import { DeviceProblem } from "./DeviceProblem.tsx";

/** The call goes on with the device from before, so the line says no more than why. */
function describeReason({ kind, problem }: DeviceChoice): string | undefined {
  if (kind === "Speaker" || problem === undefined || problem === "failed") return undefined;
  return `· ${describeProblem(kind === "Camera" ? "camera" : "microphone", problem)}`;
}

/** What did not come on in a call, with the way to get it on. */
export function CallProblems({ call }: { readonly call: LiveCall }) {
  const {
    microphoneProblem,
    camera,
    screen,
    sharedThing = "window",
    latestChoice,
    nextCallee,
  } = call;
  /** Closing the picker or stopping from the menu bar of macOS is a choice and not a problem. */
  const isScreenBroken = screen.problem === "busy" || screen.problem === "failed";
  return (
    <>
      {nextCallee !== undefined && (
        <p role="status" className="text-[13px] text-ink-secondary">
          Leave this call first to call {nextCallee}
        </p>
      )}
      {microphoneProblem !== undefined && (
        <DeviceProblem
          kind="microphone"
          problem={microphoneProblem}
          onTryAgain={toggleMicrophone}
        />
      )}
      {camera.problem !== undefined && (
        <DeviceProblem
          kind="camera"
          problem={camera.problem}
          reason={camera.reason}
          onTryAgain={toggleCamera}
        />
      )}
      {latestChoice?.problem !== undefined && (
        <ClashLine
          size="sm"
          color="var(--overlap)"
          label={`The ${latestChoice.kind.toLowerCase()} did not change`}
          detail={describeReason(latestChoice)}
          wayOut={{ label: "Try again", onClick: () => void chooseDevice(latestChoice) }}
        />
      )}
      {isScreenBroken && (
        <ClashLine
          size="sm"
          color="var(--overlap)"
          label="Your screen could not be shared"
          detail={screen.reason === undefined ? undefined : `· ${screen.reason}`}
          wayOut={{ label: "Try again", onClick: () => shareScreen(sharedThing) }}
        />
      )}
      {screen.problem === "blocked" && (
        <ClashLine
          size="sm"
          color="var(--overlap)"
          label="Airdust may not show your entire screen yet"
          detail="· Reopen Airdust after allowing it"
          wayOut={{
            label: "Open Settings",
            onClick: () => void openDesktopSystemSettings("screen"),
          }}
        />
      )}
    </>
  );
}
