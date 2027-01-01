import { useOverlayScrim } from "../behaviour/overlayScrim.ts";

/** Dims the app behind dialogs. Stays mounted, so it fades both ways and never blinks. */
export function OverlayScrim() {
  const scrim = useOverlayScrim();
  return (
    <div
      aria-hidden="true"
      data-shown={scrim.openDialogs.length > 0}
      data-instant={scrim.isInstant}
      className="airdust-scrim pointer-events-none fixed inset-0 z-[80] bg-[var(--backdrop-scrim)] backdrop-blur-[2px]"
    />
  );
}
