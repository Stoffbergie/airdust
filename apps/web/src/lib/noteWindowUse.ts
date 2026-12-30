// @effect-diagnostics globalTimers:off
import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";

const UNUSED_AFTER_MS = 60_000;
const CHECK_EVERY_MS = 15_000;
/** A pointer over the window or a key comes before what it asks for, so the daemon is ready then. */
const TOUCHES = ["pointermove", "pointerdown", "wheel", "keydown", "focus"] as const;

function tellDaemon(isUsed: boolean): void {
  void callDaemonRpc("window.noteUse", { isUsed }).catch(() => undefined);
}

/**
 * Tells the daemon when someone starts using the window and when nobody did for a while, so that it
 * can work slower and use less power meanwhile. A window that just opened counts as used.
 */
export function noteWindowUse(): () => void {
  let touchedAtMs = performance.now();
  let isUsed = true;
  const noteTouch = () => {
    touchedAtMs = performance.now();
    if (isUsed) return;
    isUsed = true;
    tellDaemon(true);
  };
  const check = () => {
    if (!isUsed || performance.now() - touchedAtMs < UNUSED_AFTER_MS) return;
    isUsed = false;
    tellDaemon(false);
  };
  const timer = setInterval(check, CHECK_EVERY_MS);
  for (const touch of TOUCHES) {
    window.addEventListener(touch, noteTouch, { capture: true, passive: true });
  }
  return () => {
    clearInterval(timer);
    for (const touch of TOUCHES) window.removeEventListener(touch, noteTouch, { capture: true });
  };
}
