import type { MediaKind, useMediaInput } from "../lib/useMediaInput.ts";
import { DeviceProblem } from "./calls/DeviceProblem.tsx";

/** Says why the camera or microphone is off, and how to get it on. */
export function CallDeviceNote(props: {
  readonly controls: Readonly<Record<MediaKind, ReturnType<typeof useMediaInput>>>;
}) {
  const { controls } = props;
  const failed = (["camera", "microphone"] as const).flatMap((kind) => {
    const problem = controls[kind].input.problem;
    return problem === undefined ? [] : [{ kind, problem }];
  });
  if (failed.length === 0) return null;
  return (
    <div className="flex flex-col items-end gap-1">
      {failed.map(({ kind, problem }) => (
        <DeviceProblem
          key={kind}
          kind={kind}
          problem={problem}
          onTryAgain={() => void controls[kind].turnOn()}
        />
      ))}
    </div>
  );
}
