import { describeProblem } from "../lib/describeLobby.ts";
import { isDesktopHost, openDesktopSystemSettings } from "../lib/desktopHost.ts";
import type { MediaKind, useMediaInput } from "../lib/useMediaInput.ts";
import { ClashLine } from "./ui/clash-line.tsx";

/** Says why the camera or microphone did not come on. */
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
      {failed.map(({ kind, problem }) => {
        const isDesktopBlocked = problem === "blocked" && isDesktopHost();
        return (
          <ClashLine
            key={kind}
            size="sm"
            color="var(--overlap)"
            label={describeProblem(kind, problem)}
            detail={isDesktopBlocked ? "Reopen Airdust after allowing it" : undefined}
            wayOut={
              isDesktopBlocked
                ? { label: "Open Settings", onClick: () => void openDesktopSystemSettings(kind) }
                : { label: "Try again", onClick: () => void controls[kind].turnOn() }
            }
          />
        );
      })}
    </div>
  );
}
