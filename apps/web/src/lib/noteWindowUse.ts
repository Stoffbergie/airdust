// @effect-diagnostics globalTimers:off
import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";

/** Long enough for what a click or a key asks for. */
const USED_FOR_MS = 1500;
/** A window that opens or comes back asks for a lot before anyone touches it. */
const OPENS_WITHIN_MS = 5000;
const TELL_AGAIN_MS = 5 * 60_000;
const TRY_AGAIN_MS = 5000;

const EDITING_KEYS = new Set(["ArrowLeft", "ArrowRight", "Backspace", "Delete", "Shift"]);

/** Whether a key only writes text in a message, which asks the daemon for nothing. */
function isWriting({ key, target, metaKey, ctrlKey }: KeyboardEvent): boolean {
  const isMessage = target instanceof HTMLElement && target.isContentEditable;
  if (!isMessage && !(target instanceof HTMLTextAreaElement)) return false;
  const opensPeople = key === "@";
  const isCharacter = key.length === 1 && !opensPeople && !metaKey && !ctrlKey;
  return isCharacter || EDITING_KEYS.has(key);
}

async function tellDaemon(isUsed: boolean): Promise<boolean> {
  try {
    await callDaemonRpc("window.noteUse", { isUsed });
    return true;
  } catch {
    return false;
  }
}

/**
 * Has the daemon hurry for a moment after each click and key and when the window is back, and tells
 * it when that is over. In between it is quick enough for reading and scrolling at a tenth of the
 * energy. Says now and then that nothing is asked, as a daemon that restarted takes the window for
 * a new one.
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
    usedUntilMs = Math.max(usedUntilMs, performance.now() + USED_FOR_MS);
    if (isUsed) return;
    isUsed = true;
    checkAtEnd();
    void tellDaemon(true).then((isTold) => {
      if (!isTold) setTimeout(() => (isUsed = false), TRY_AGAIN_MS);
    });
  };
  const noteKey = (event: KeyboardEvent) => {
    if (!isWriting(event)) noteTouch();
  };
  checkAtEnd();
  window.addEventListener("focus", noteTouch);
  window.addEventListener("pointerdown", noteTouch, { capture: true, passive: true });
  window.addEventListener("keydown", noteKey, { capture: true, passive: true });
  return () => {
    clearTimeout(timer);
    window.removeEventListener("focus", noteTouch);
    window.removeEventListener("pointerdown", noteTouch, { capture: true });
    window.removeEventListener("keydown", noteKey, { capture: true });
  };
}
