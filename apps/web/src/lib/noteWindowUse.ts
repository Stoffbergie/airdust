// @effect-diagnostics globalTimers:off
import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";

const UNUSED_AFTER_MS = 60_000;
const CHECK_EVERY_MS = 15_000;
const TELL_AGAIN_MS = 5 * 60_000;
const TRY_AGAIN_MS = 5000;
/** A pointer over the window or a key comes before what it asks for, so the daemon is ready then. */
const TOUCHES = ["pointermove", "pointerdown", "wheel", "keydown", "focus"] as const;

async function tellDaemon(isUsed: boolean): Promise<boolean> {
  try {
    await callDaemonRpc("window.noteUse", { isUsed });
    return true;
  } catch {
    return false;
  }
}

/**
 * Tells the daemon when someone starts using the window and when nobody did for a while, so that it
 * can work slower and use less power meanwhile. A window that just opened counts as used. Says now
 * and then that nobody does, as a daemon that restarted takes the window for a new one.
 */
export function noteWindowUse(): () => void {
  let touchedAtMs = performance.now();
  let isUsed = true;
  let toldAtMs = 0;
  const noteTouch = () => {
    touchedAtMs = performance.now();
    if (isUsed) return;
    isUsed = true;
    void tellDaemon(true).then((isTold) => {
      if (!isTold) setTimeout(() => (isUsed = false), TRY_AGAIN_MS);
    });
  };
  const check = () => {
    const nowMs = performance.now();
    if (nowMs - touchedAtMs < UNUSED_AFTER_MS) return;
    if (!isUsed && nowMs - toldAtMs < TELL_AGAIN_MS) return;
    isUsed = false;
    toldAtMs = nowMs;
    void tellDaemon(false);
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
