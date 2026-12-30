// @effect-diagnostics globalTimers:off
import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";

/** Long enough for what a click asks for. Reading what is on screen asks nothing. */
const UNUSED_AFTER_MS = 4000;
/** The last click before someone goes to another app still gets its answer at full speed. */
const UNUSED_AFTER_LEAVING_MS = 1000;
/** A window that opens asks for a lot before anyone touches it. */
const OPENS_WITHIN_MS = 15_000;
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
 * Tells the daemon when someone touches the window and when they stopped or left, so that it only
 * takes the power to be quick while that is noticed. Says now and then that nobody does, as a
 * daemon that restarted takes the window for a new one.
 */
export function noteWindowUse(): () => void {
  let usedUntilMs = performance.now() + OPENS_WITHIN_MS;
  let isUsed = true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const checkAtEnd = () => {
    clearTimeout(timer);
    timer = setTimeout(check, Math.max(0, usedUntilMs - performance.now()));
  };
  const check = () => {
    if (performance.now() < usedUntilMs) {
      checkAtEnd();
      return;
    }
    isUsed = false;
    void tellDaemon(false);
    timer = setTimeout(check, TELL_AGAIN_MS);
  };
  const noteTouch = () => {
    usedUntilMs = Math.max(usedUntilMs, performance.now() + UNUSED_AFTER_MS);
    if (isUsed) return;
    isUsed = true;
    checkAtEnd();
    void tellDaemon(true).then((isTold) => {
      if (!isTold) setTimeout(() => (isUsed = false), TRY_AGAIN_MS);
    });
  };
  /** The mail on screen is a page of its own, and going there is not leaving. */
  const noteLeave = () => {
    if (document.hasFocus()) return;
    usedUntilMs = Math.min(usedUntilMs, performance.now() + UNUSED_AFTER_LEAVING_MS);
    if (isUsed) checkAtEnd();
  };
  checkAtEnd();
  window.addEventListener("blur", noteLeave);
  for (const touch of TOUCHES) {
    window.addEventListener(touch, noteTouch, { capture: true, passive: true });
  }
  return () => {
    clearTimeout(timer);
    window.removeEventListener("blur", noteLeave);
    for (const touch of TOUCHES) window.removeEventListener(touch, noteTouch, { capture: true });
  };
}
