import {
  attachFrameListeners,
  buildFrameDocument,
  measureContentHeight,
  WIDEST,
  WRAPS,
} from "./mailFrameDocument.ts";
import { foldHistory, type HistoryFold } from "./mailHistoryFold.ts";
import { readMailLayout } from "./mailMedia.ts";
import { showMailPicture } from "./mailPictures.ts";
import { type HostLook, setMailInTheme } from "./mailTheme.ts";
import { stayInPlace } from "./useConversationScroll.ts";

const SMALLEST = 0.7;
const SETTLE_MS = 150;

/** Finds what a mail sets the width of its text on: its body, whose style is on a div in the frame. */
function listBodyBoxes({ body }: Document): ReadonlyArray<HTMLElement> {
  return [body, ...body.querySelectorAll<HTMLElement>(":scope > div")];
}

/** Notes how wide a mail lets its body and pictures be, which would be lost when it wraps. */
function noteWidest(doc: Document): void {
  for (const box of listBodyBoxes(doc)) {
    const { maxWidth } = getComputedStyle(box);
    box.style.setProperty(WIDEST, maxWidth === "none" ? "stretch" : maxWidth);
  }
  for (const image of doc.images) {
    const { maxWidth } = getComputedStyle(image);
    image.style.setProperty(WIDEST, /^[\d.]+(?:px|%)$/.test(maxWidth) ? maxWidth : "100%");
  }
}

/**
 * Makes a mail that is wider than the pane fit in it, as far as its text stays readable. The body
 * takes the whole pane only when the mail does not fit otherwise. A hidden one has no width to fit
 * in.
 */
function fitWidth(doc: Document): void {
  const { body, documentElement: root } = doc;
  if (root.clientWidth === 0) return;
  const isTooWide = () => root.scrollWidth > root.clientWidth;
  body.classList.remove(WRAPS);
  body.style.zoom = "";
  if (!isTooWide()) return;
  noteWidest(doc);
  body.classList.add(WRAPS);
  if (isTooWide()) {
    for (const box of listBodyBoxes(doc)) box.style.setProperty(WIDEST, "stretch");
  }
  let scale = 1;
  while (scale > SMALLEST && isTooWide()) {
    scale = Math.max(SMALLEST, (scale * root.clientWidth) / root.scrollWidth);
    body.style.zoom = String(scale);
  }
}

/**
 * Runs once the frame has kept a new width for a moment, so not at every step of a drag, and at
 * once when it comes into view.
 */
function watchWidth(iframe: HTMLIFrameElement, onSettled: () => void) {
  let settledWidth = iframe.clientWidth;
  let timer = 0;
  const settle = () => {
    if (iframe.clientWidth === settledWidth) return;
    settledWidth = iframe.clientWidth;
    if (settledWidth > 0) onSettled();
  };
  const observer = new ResizeObserver(() => {
    window.clearTimeout(timer);
    if (settledWidth === 0 || iframe.clientWidth === 0) settle();
    else timer = window.setTimeout(settle, SETTLE_MS);
  });
  observer.observe(iframe);
  return () => {
    window.clearTimeout(timer);
    observer.disconnect();
  };
}

/**
 * Writes a mail into its sandboxed frame, in the look of the app, and keeps the frame as tall as
 * the mail. Links open outside or jump within the mail, and keys reach the app as if the mail were
 * part of the page. A mail that was hidden, or that has another layout for the new width of the
 * pane, has to be shown again.
 */
export function showMailInFrame(
  iframe: HTMLIFrameElement,
  html: string,
  look: HostLook,
  callbacks: {
    readonly onHeight: (height: number) => void;
    readonly onOutdated: () => void;
    /** Folds the earlier mails that it repeats, when given. */
    readonly history?: HistoryFold | undefined;
  },
): () => void {
  const doc = iframe.contentDocument;
  if (doc === null) return () => undefined;
  const wasHidden = iframe.clientWidth === 0;
  doc.open();
  doc.write(buildFrameDocument(html, look.fontFamily));
  doc.close();
  const madeFor = setMailInTheme(doc, look);
  for (const image of doc.images) if (image.complete) showMailPicture(image, madeFor.get(image));

  const measure = () => callbacks.onHeight(measureContentHeight(iframe, doc));
  const { history } = callbacks;
  if (history !== undefined) {
    const onChange = (isFolded: boolean) => {
      stayInPlace(iframe);
      history.onChange(isFolded);
      fitWidth(doc);
      measure();
    };
    foldHistory(doc, look, { ...history, onChange });
  }
  fitWidth(doc);
  measure();
  const settleCap = window.setTimeout(measure, 100);
  const observer = new ResizeObserver(measure);
  observer.observe(doc.body);
  const layout = readMailLayout(doc);
  const stopWatching = watchWidth(iframe, () => {
    if (wasHidden || readMailLayout(doc) !== layout) {
      callbacks.onOutdated();
      return;
    }
    fitWidth(doc);
    measure();
  });
  const listeners = new AbortController();
  const onImageLoad = (image: HTMLImageElement) => {
    showMailPicture(image, madeFor.get(image));
    fitWidth(doc);
  };
  attachFrameListeners(iframe, doc, { measure, onImageLoad }, listeners.signal);

  return () => {
    window.clearTimeout(settleCap);
    observer.disconnect();
    stopWatching();
    listeners.abort();
  };
}
