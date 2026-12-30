// @effect-diagnostics globalTimers:off
import * as Electron from "electron";

const CHECK_EVERY_MS = 30_000;
const UNTOUCHED_S = 120;
/** Ends what would go round forever. What shows once still plays, as it may bring something in. */
const REST_CSS = "*, *::before, *::after { animation-iteration-count: 1 !important; }";
/** A change of whether pictures move only counts for those set after it. They are kept, not loaded. */
const SET_PICTURES_AGAIN = "for (const image of document.images) image.src = image.src";

/**
 * Stops moving pictures and endless animations while nobody touches the Mac, as an open window
 * would otherwise keep drawing. They go on with the first touch of the window.
 */
export function restWhileUntouched(win: Electron.BrowserWindow): void {
  const contents = win.webContents;
  let restCss: Promise<string> | undefined;

  const letPicturesMove = (canMove: boolean) => {
    contents.setImageAnimationPolicy(canMove ? "animate" : "noAnimation");
    void contents.executeJavaScript(SET_PICTURES_AGAIN).catch(() => undefined);
  };
  const wake = () => {
    if (restCss === undefined) return;
    contents.off("input-event", wake);
    letPicturesMove(true);
    void restCss.then((key) => contents.removeInsertedCSS(key)).catch(() => undefined);
    restCss = undefined;
  };
  const rest = () => {
    if (restCss !== undefined) return;
    letPicturesMove(false);
    contents.on("input-event", wake);
    restCss = contents.insertCSS(REST_CSS, { cssOrigin: "user" });
  };
  const check = () => {
    const isUntouched = Electron.powerMonitor.getSystemIdleTime() >= UNTOUCHED_S;
    if (isUntouched) rest();
    else wake();
  };

  const timer = setInterval(check, CHECK_EVERY_MS);
  win.on("focus", wake);
  win.once("closed", () => clearInterval(timer));
}
