import { describeProblem } from "../../lib/describeLobby.ts";
import { isDesktopHost, openDesktopSystemSettings } from "../../lib/desktopHost.ts";
import type { MediaKind, MediaProblem } from "../../lib/useMediaInput.ts";
import { ClashLine } from "../ui/clash-line.tsx";

/** Says why a camera or microphone is off, with the way to get it on. */
export function DeviceProblem(props: {
  readonly kind: MediaKind;
  readonly problem: MediaProblem;
  readonly reason?: string | undefined;
  readonly onTryAgain: () => void;
}) {
  const { kind, problem, reason, onTryAgain } = props;
  const isDesktopBlocked = problem === "blocked" && isDesktopHost();
  const more = isDesktopBlocked ? "Reopen Airdust after allowing it" : reason;
  return (
    <ClashLine
      size="sm"
      color="var(--overlap)"
      label={describeProblem(kind, problem)}
      detail={more === undefined ? undefined : `· ${more}`}
      wayOut={
        isDesktopBlocked
          ? { label: "Open Settings", onClick: () => void openDesktopSystemSettings(kind) }
          : { label: "Try again", onClick: onTryAgain }
      }
    />
  );
}
