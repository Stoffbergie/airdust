import { describeProblem } from "../../lib/describeLobby.ts";
import { isDesktopHost, openDesktopSystemSettings } from "../../lib/desktopHost.ts";
import type { MediaKind, MediaProblem } from "../../lib/useMediaInput.ts";
import { ClashLine } from "../ui/clash-line.tsx";

/** Says why a camera or microphone is off, with the way to get it on. */
export function DeviceProblem(props: {
  readonly kind: MediaKind;
  readonly problem: MediaProblem;
  readonly onTryAgain: () => void;
}) {
  const { kind, problem, onTryAgain } = props;
  const isDesktopBlocked = problem === "blocked" && isDesktopHost();
  return (
    <ClashLine
      size="sm"
      color="var(--overlap)"
      label={describeProblem(kind, problem)}
      detail={isDesktopBlocked ? "Reopen Airdust after allowing it" : undefined}
      wayOut={
        isDesktopBlocked
          ? { label: "Open Settings", onClick: () => void openDesktopSystemSettings(kind) }
          : { label: "Try again", onClick: onTryAgain }
      }
    />
  );
}
