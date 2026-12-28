import {
  type LiveCall,
  toggleCamera,
  toggleMicrophone,
  toggleScreen,
} from "../../lib/calls/liveCall.ts";
import { ClashLine } from "../ui/clash-line.tsx";
import { DeviceProblem } from "./DeviceProblem.tsx";

/** What did not come on in a call, with the way to get it on. */
export function CallProblems({ call }: { readonly call: LiveCall }) {
  const { microphoneProblem, camera, screen } = call;
  /** Closing the picker or stopping from the menu bar of macOS is a choice and not a problem. */
  const isScreenBroken = screen.problem === "busy" || screen.problem === "failed";
  return (
    <>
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
      {isScreenBroken && (
        <ClashLine
          size="sm"
          color="var(--overlap)"
          label="Your screen could not be shared"
          detail={screen.reason === undefined ? undefined : `· ${screen.reason}`}
          wayOut={{ label: "Try again", onClick: toggleScreen }}
        />
      )}
    </>
  );
}
