// @effect-diagnostics globalTimers:off
const REST_AFTER_HIDDEN_MS = 30_000;

/**
 * Keeps something going while the window can be seen. It ends once the window has been hidden for a
 * while, and starts again the moment the window is back.
 */
export function whileWindowIsUsed(start: () => () => void): () => void {
  let stop: (() => void) | null = start();
  let restTimer: ReturnType<typeof setTimeout> | undefined;
  const rest = () => {
    stop?.();
    stop = null;
  };
  const followVisibility = () => {
    clearTimeout(restTimer);
    if (document.visibilityState === "hidden") restTimer = setTimeout(rest, REST_AFTER_HIDDEN_MS);
    else stop ??= start();
  };
  followVisibility();
  document.addEventListener("visibilitychange", followVisibility);
  return () => {
    document.removeEventListener("visibilitychange", followVisibility);
    clearTimeout(restTimer);
    rest();
  };
}
