import { openExternalLink } from "./desktopHost.ts";
import { isImageInDesignedColumn } from "./mailDesign.ts";
import { type HostFonts, readHostFonts } from "./mailFonts.ts";
import { applyMailLook, type HostLook, PLAIN_MAIL_CSS } from "./mailLook.ts";
import { ROOMY_MAIL_CSS } from "./mailRoomy.ts";

const FRAME_CSP_PREFIX =
  "default-src 'none'; img-src data: https:; media-src data: https:; style-src 'unsafe-inline'";
const MEASURING_HEIGHT = "60px";

function buildFrameDocument(html: string, fonts: HostFonts): string {
  const fontSrc = ["data:", ...fonts.allowedSources].join(" ");
  const csp = `${FRAME_CSP_PREFIX}; font-src ${fontSrc}`;
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="${csp}" />
<style>
  ${fonts.css}
  html { color-scheme: light; background: #ffffff; color: #18181b; }
  html, body {
    margin: 0;
    padding: 0;
    font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", system-ui, sans-serif;
    font-size: 15px;
    line-height: 1.58;
    -webkit-font-smoothing: antialiased;
    overflow-wrap: break-word;
  }
  html { overflow: auto; }
  body { box-sizing: border-box; display: flow-root; }
  img { max-width: 100%; height: auto; }
  pre, code { white-space: pre-wrap; }
  a { color: #2563eb; }
  blockquote {
    margin: 12px 0;
    padding-left: 12px;
    border-left: 2px solid rgba(128, 128, 128, 0.35);
    opacity: 0.85;
  }
  ${ROOMY_MAIL_CSS}
  ${PLAIN_MAIL_CSS}
</style>
</head>
<body>${html}</body>
</html>`;
}

/**
 * Measured from a fixed height, so mail sized to its window cannot keep growing its own frame. What
 * holds the frame keeps its height meanwhile, so a reader who has scrolled down stays there.
 */
function measureContentHeight(iframe: HTMLIFrameElement, doc: Document): number {
  const holder = iframe.parentElement;
  const shownHeight = iframe.style.height;
  if (holder !== null) holder.style.minHeight = `${String(holder.offsetHeight)}px`;
  iframe.style.height = MEASURING_HEIGHT;
  const root = doc.documentElement;
  const horizontalScrollbar = iframe.clientHeight - root.clientHeight;
  const height = root.scrollHeight + horizontalScrollbar;
  iframe.style.height = shownHeight;
  if (holder !== null) holder.style.minHeight = "";
  return height;
}

function findLinkHref(target: EventTarget | null): string | null {
  if (target === null || !("closest" in target) || typeof target.closest !== "function") {
    return null;
  }
  const { closest } = target as { readonly closest: (selector: string) => Element | null };
  return closest.call(target, "a[href]")?.getAttribute("href") ?? null;
}

function decodeFragment(fragment: string): string {
  try {
    return decodeURIComponent(fragment);
  } catch {
    return fragment;
  }
}

function followLink(doc: Document, href: string): void {
  if (href.startsWith("#")) {
    const name = decodeFragment(href.slice(1));
    const isTop = name === "" || name.toLowerCase() === "top";
    const target =
      doc.getElementById(name) ??
      doc.getElementsByName(name)[0] ??
      (isTop ? doc.documentElement : undefined);
    target?.scrollIntoView();
  } else if (URL.canParse(href)) {
    openExternalLink(href);
  }
}

function hideBrokenImage(image: HTMLImageElement): void {
  image.style.visibility = "hidden";
}

/** How a mail came out in its frame: how tall, and whether it has a design of its own. */
export interface ShownMail {
  readonly height: number;
  readonly isDesigned: boolean;
}

function attachFrameListeners(
  iframe: HTMLIFrameElement,
  doc: Document,
  callbacks: {
    readonly measure: () => void;
    readonly onImageLoad: (img: HTMLImageElement) => boolean;
    readonly onImageError: (img: HTMLImageElement) => void;
  },
  signal: AbortSignal,
): void {
  const capture = { capture: true, signal };
  doc.addEventListener(
    "load",
    (event) => {
      const image = Array.from(doc.images).find((candidate) => candidate === event.target);
      if (image !== undefined && callbacks.onImageLoad(image)) return;
      callbacks.measure();
    },
    capture,
  );
  doc.addEventListener(
    "error",
    (event) => {
      const image = Array.from(doc.images).find((candidate) => candidate === event.target);
      if (image === undefined) return;
      hideBrokenImage(image);
      callbacks.onImageError(image);
    },
    capture,
  );
  doc.addEventListener(
    "click",
    (event) => {
      const href = findLinkHref(event.target);
      if (href === null) return;
      event.preventDefault();
      followLink(doc, href);
    },
    capture,
  );
  doc.addEventListener(
    "keydown",
    (event) => {
      const wasHandled = !iframe.dispatchEvent(new KeyboardEvent("keydown", event));
      if (wasHandled) event.preventDefault();
    },
    capture,
  );
}

type AppliedMailLook = ReturnType<typeof applyMailLook>;

function writeFrameLook(
  iframe: HTMLIFrameElement,
  doc: Document,
  frameDoc: string,
  look: HostLook,
): AppliedMailLook {
  iframe.style.colorScheme = "light";
  doc.open();
  doc.write(frameDoc);
  doc.close();
  const applied = applyMailLook(doc, look);
  if (!applied.isDesigned) iframe.style.colorScheme = look.colorScheme;
  for (const image of doc.querySelectorAll("img")) {
    if (image.complete && image.naturalWidth === 0) hideBrokenImage(image);
  }
  return applied;
}

function recheckDesigned(
  iframe: HTMLIFrameElement,
  doc: Document,
  look: HostLook,
  applied: AppliedMailLook,
): AppliedMailLook {
  applied.resetRoomy();
  const next = applyMailLook(doc, look);
  if (!next.isDesigned) iframe.style.colorScheme = look.colorScheme;
  return next;
}

function applyPendingDarkBacking(image: HTMLImageElement, isDesigned: boolean): void {
  if (isDesigned || image.dataset["darkBack"] !== "1") return;
  if (image.offsetWidth === 0 || image.offsetHeight === 0) return;
  delete image.dataset["darkBack"];
  if (image.offsetWidth > 2 && image.offsetHeight > 2) {
    image.style.setProperty("background-color", "rgb(255 255 255)", "important");
  }
}

function flushPendingDarkBackings(doc: Document, isDesigned: boolean): void {
  if (isDesigned) return;
  for (const image of doc.querySelectorAll<HTMLImageElement>('img[data-dark-back="1"]')) {
    applyPendingDarkBacking(image, false);
  }
}

function isTinyImageInContainer(image: HTMLImageElement): boolean {
  return (
    (image.offsetWidth <= 2 || image.offsetHeight <= 2) && image.closest("div, table") !== null
  );
}

function shouldRecheckOnLoad(
  doc: Document,
  image: HTMLImageElement,
  isDesigned: boolean,
  recheckedSrcs: Set<string>,
): boolean {
  applyPendingDarkBacking(image, isDesigned);
  if (isDesigned || image.naturalWidth <= 2 || image.naturalHeight <= 2) return false;
  if (recheckedSrcs.has(image.src)) return false;
  const view = doc.defaultView;
  if (view === null || !isImageInDesignedColumn(view, image)) return false;
  recheckedSrcs.add(image.src);
  return true;
}

const EMPTY_APPLIED: AppliedMailLook = {
  isDesigned: false,
  refreshRoomy: () => undefined,
  resetRoomy: () => undefined,
};

function watchFrameHeight(doc: Document, measure: () => void, signal: AbortSignal): () => void {
  const settleCap = window.setTimeout(measure, 100);
  const observer = new ResizeObserver(measure);
  observer.observe(doc.documentElement);
  observer.observe(doc.body);
  void doc.fonts.ready.then(() => {
    if (!signal.aborted) measure();
  });
  return () => {
    window.clearTimeout(settleCap);
    observer.disconnect();
  };
}

/**
 * Writes a mail into its sandboxed frame and keeps the frame as tall as the mail. Links open
 * outside or jump within the mail, and keys reach the app as if the mail were part of the page.
 */
export function showMailInFrame(
  iframe: HTMLIFrameElement,
  mail: { readonly html: string; readonly readLook: () => HostLook },
  onShown: (shown: ShownMail) => void,
): () => void {
  const doc = iframe.contentDocument;
  if (doc === null) return () => undefined;
  const frameDoc = buildFrameDocument(mail.html, readHostFonts(mail.readLook().fontFamily));
  const recheckedSrcs = new Set<string>();
  let applied: AppliedMailLook = EMPTY_APPLIED;
  let stopHeight: (() => void) | undefined;
  let listeners: AbortController | undefined;
  const stopWatching = () => {
    stopHeight?.();
    listeners?.abort();
  };
  const measure = () => {
    flushPendingDarkBackings(doc, applied.isDesigned);
    applied.refreshRoomy();
    onShown({ isDesigned: applied.isDesigned, height: measureContentHeight(iframe, doc) });
  };
  const recheckIfDesigned = (image: HTMLImageElement) => {
    if (!applied.isDesigned || image.closest("div, table") === null) return;
    applied = recheckDesigned(iframe, doc, mail.readLook(), applied);
    measure();
  };
  const render = () => {
    stopWatching();
    applied = writeFrameLook(iframe, doc, frameDoc, mail.readLook());
    measure();
    listeners = new AbortController();
    stopHeight = watchFrameHeight(doc, measure, listeners.signal);
    attachFrameListeners(
      iframe,
      doc,
      {
        measure,
        onImageLoad: (image) => {
          if (applied.isDesigned) {
            if (isTinyImageInContainer(image)) recheckIfDesigned(image);
            return false;
          }
          if (!shouldRecheckOnLoad(doc, image, applied.isDesigned, recheckedSrcs)) return false;
          render();
          return true;
        },
        onImageError: recheckIfDesigned,
      },
      listeners.signal,
    );
  };
  render();
  return stopWatching;
}
