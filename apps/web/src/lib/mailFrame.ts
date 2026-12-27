import {
  attachFrameListeners,
  buildFrameDocument,
  measureContentHeight,
  WRAPS,
} from "./mailFrameDocument.ts";
import { showMailPicture } from "./mailPictures.ts";
import { type HostLook, setMailInTheme } from "./mailTheme.ts";

const SMALLEST = 0.7;

/** Makes a mail that is wider than the pane fit in it, as far as its text stays readable. */
function fitWidth(doc: Document): void {
  const { body, documentElement: root } = doc;
  const isTooWide = () => root.scrollWidth > root.clientWidth;
  body.classList.remove(WRAPS);
  body.style.zoom = "";
  if (!isTooWide()) return;
  body.classList.add(WRAPS);
  let scale = 1;
  while (scale > SMALLEST && isTooWide()) {
    scale = Math.max(SMALLEST, (scale * root.clientWidth) / root.scrollWidth);
    body.style.zoom = String(scale);
  }
}

/**
 * Writes a mail into its sandboxed frame, in the look of the app, and keeps the frame as tall as
 * the mail. Links open outside or jump within the mail, and keys reach the app as if the mail were
 * part of the page.
 */
export function showMailInFrame(
  iframe: HTMLIFrameElement,
  html: string,
  look: HostLook,
  onHeight: (height: number) => void,
): () => void {
  const doc = iframe.contentDocument;
  if (doc === null) return () => undefined;
  doc.open();
  doc.write(buildFrameDocument(html, look.fontFamily));
  doc.close();
  const madeFor = setMailInTheme(doc, look);
  for (const image of doc.images) if (image.complete) showMailPicture(image, madeFor.get(image));

  let fittedWidth = 0;
  const measure = () => {
    if (iframe.clientWidth !== fittedWidth) fitWidth(doc);
    fittedWidth = iframe.clientWidth;
    onHeight(measureContentHeight(iframe, doc));
  };
  measure();
  const settleCap = window.setTimeout(measure, 100);
  const observer = new ResizeObserver(measure);
  observer.observe(doc.body);
  const listeners = new AbortController();
  const onImageLoad = (image: HTMLImageElement) => {
    showMailPicture(image, madeFor.get(image));
    fittedWidth = 0;
  };
  attachFrameListeners(iframe, doc, { measure, onImageLoad }, listeners.signal);

  return () => {
    window.clearTimeout(settleCap);
    observer.disconnect();
    listeners.abort();
  };
}
