// @effect-diagnostics globalTimers:off
import * as Electron from "electron";

const CHECK_EVERY_MS = 30_000;
const UNTOUCHED_S = 120;
/** The window and the mails in it, which are pages of their own. */
const PAGES = `[document, ...[...document.querySelectorAll("iframe")]
  .flatMap((frame) => frame.contentDocument ?? [])]`;
/**
 * A change of whether pictures move only counts for those set after it. Those that did load are
 * kept, and others are left alone, as they would be asked for again.
 */
const SET_PICTURES_AGAIN = `for (const image of page.images) {
    if (image.naturalWidth > 0) image.src = image.src;
  }`;
/** Ends what would go round forever. What shows once still plays, as it may bring something in. */
const REST = `for (const page of ${PAGES}) {
  ${SET_PICTURES_AGAIN}
  const sheet = new page.defaultView.CSSStyleSheet();
  sheet.replaceSync("*, *::before, *::after { animation-iteration-count: 1 !important; }");
  sheet.isForRest = true;
  page.adoptedStyleSheets = [...page.adoptedStyleSheets, sheet];
}`;
const WAKE = `for (const page of ${PAGES}) {
  ${SET_PICTURES_AGAIN}
  page.adoptedStyleSheets = page.adoptedStyleSheets.filter((sheet) => !sheet.isForRest);
}`;

/**
 * Stops moving pictures and endless animations while nobody touches the Mac, as an open window
 * would otherwise keep drawing. They go on with the first touch of the window.
 */
export function restWhileUntouched(win: Electron.BrowserWindow): void {
  const contents = win.webContents;
  let isResting = false;

  const setResting = (rests: boolean) => {
    if (rests === isResting) return;
    isResting = rests;
    contents.setImageAnimationPolicy(rests ? "noAnimation" : "animate");
    void contents.executeJavaScript(rests ? REST : WAKE).catch(() => undefined);
    if (rests) contents.on("input-event", wake);
    else contents.off("input-event", wake);
  };
  const wake = () => setResting(false);
  const check = () => setResting(Electron.powerMonitor.getSystemIdleTime() >= UNTOUCHED_S);

  const timer = setInterval(check, CHECK_EVERY_MS);
  win.on("focus", wake);
  win.on("move", wake);
  contents.on("did-finish-load", wake);
  win.once("closed", () => clearInterval(timer));
}
