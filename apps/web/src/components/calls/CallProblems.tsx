import { type LiveCall, toggleCamera, toggleMicrophone } from "../../lib/calls/liveCall.ts";
import { DeviceProblem } from "./DeviceProblem.tsx";

/** What did not come on in a call, with the way to get it on. */
export function CallProblems({ call }: { readonly call: LiveCall }) {
  const { microphoneProblem, camera } = call;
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
    </>
  );
}
