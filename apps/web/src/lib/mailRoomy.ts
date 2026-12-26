import { readColour } from "./mailColour.ts";
import { isColoured } from "./mailParts.ts";

const COVERING_SHARE = 0.9;
const INSPECTED_AT_MOST = 3_000;

/** The rules for a designed mail that is not coloured up to its edges. */
export const ROOMY_MAIL_CSS = `
  html[data-look="roomy"] { padding: 24px; }`;

function isTranslucent(style: CSSStyleDeclaration): boolean {
  const colour = readColour(style.backgroundColor);
  return colour !== undefined && colour.alpha > 0 && colour.alpha < 1;
}

function isColouredToEdges(view: Window, body: HTMLElement): boolean {
  return [...body.querySelectorAll<HTMLElement>("div, table, tr, td, th")]
    .slice(0, INSPECTED_AT_MOST)
    .some(
      (block) =>
        block.offsetWidth >= body.offsetWidth &&
        block.offsetHeight >= body.offsetHeight * COVERING_SHARE &&
        isColoured(view.getComputedStyle(block)),
    );
}

/**
 * Keeps 24px padding around a designed mail while it fits without sideways scrolling, and drops the
 * padding whenever an image load, narrower pane, full-width coloured panel, or translucent body
 * background would break layout or contrast.
 */
export function makeRoomyControls(view: Window): {
  readonly refreshRoomy: () => void;
  readonly resetRoomy: () => void;
} {
  const { body, documentElement } = view.document;
  const priorHtmlBg = documentElement.style.getPropertyValue("background-color");
  const priorHtmlPrio = documentElement.style.getPropertyPriority("background-color");
  const restoreHtmlBg = () =>
    documentElement.style.setProperty("background-color", priorHtmlBg, priorHtmlPrio);
  const resetRoomy = () => {
    delete documentElement.dataset["look"];
    restoreHtmlBg();
  };
  const setRoomy = (on: boolean, page: CSSStyleDeclaration) => {
    if (!on) {
      resetRoomy();
      return;
    }
    documentElement.dataset["look"] = "roomy";
    if (isColoured(page)) {
      documentElement.style.setProperty("background-color", page.backgroundColor, "important");
    } else {
      restoreHtmlBg();
    }
  };
  const refreshRoomy = () => {
    resetRoomy();
    const page = view.getComputedStyle(body);
    const htmlStyle = view.getComputedStyle(documentElement);
    const canBeRoomy =
      page.backgroundImage === "none" &&
      htmlStyle.backgroundImage === "none" &&
      !isTranslucent(page) &&
      !isColouredToEdges(view, body) &&
      documentElement.scrollWidth <= documentElement.clientWidth;
    if (!canBeRoomy) return;
    setRoomy(true, page);
    if (documentElement.scrollWidth > documentElement.clientWidth) resetRoomy();
  };
  return { refreshRoomy, resetRoomy };
}
