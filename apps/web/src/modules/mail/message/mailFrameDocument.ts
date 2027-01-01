import { dismissOpenMenus } from "../../../ui/behaviour/dismissMenus.ts";
import { openLinkMenu } from "../../links/linkMenu.ts";
import { openLink } from "../../links/openLink.ts";

const FRAME_CSP =
  "default-src 'none'; img-src data: https:; media-src data: https:; font-src data:; style-src 'unsafe-inline'";
const MEASURING_HEIGHT = "60px";
/** On a mail whose wide parts have to wrap. */
export const WRAPS = "airdust-mail-wraps";
/** How wide a mail lets its body or a picture be, on each of them. */
export const WIDEST = "--airdust-widest";

/** Hides an image whose network or data load failed. */
export function hideBrokenImage(image: HTMLImageElement): void {
  image.style.visibility = "hidden";
}

/**
 * Measured from a fixed height, so mail sized to its window cannot keep growing its own frame. What
 * holds the frame keeps its height meanwhile, so a reader who has scrolled down stays there.
 */
export function measureContentHeight(iframe: HTMLIFrameElement, doc: Document): number {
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

/**
 * The mail is laid out in its light colours, whatever the app or the Mac is in, so that it can be
 * set in those of the app. A mail wider than the pane wraps first, and is made smaller after that.
 */
export function buildFrameDocument(html: string, font: string): string {
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="${FRAME_CSP}" />
<style>
  html { color-scheme: light; overflow: auto; }
  html, body { margin: 0; padding: 0; }
  body {
    box-sizing: border-box;
    color: #18181b;
    font: 15px/1.6 ${font};
    -webkit-font-smoothing: antialiased;
    overflow-wrap: break-word;
  }
  p:first-child { margin-top: 0; }
  img { max-width: 100%; height: auto; }
  pre, code { white-space: pre-wrap; }
  a { color: #2563eb; }
  hr, table[border]:not([border="0"]), table[border]:not([border="0"]) :is(td, th) { border-style: solid; }
  blockquote { margin: 12px 0; padding-left: 12px; border-left: 2px solid #d4d4d8; color: #52525b; }
  .${WRAPS}, .${WRAPS} * {
    box-sizing: border-box !important;
    min-width: 0 !important;
    max-width: 100% !important;
    text-wrap-mode: wrap !important;
  }
  body.${WRAPS}, body.${WRAPS} > div { max-width: var(${WIDEST}) !important; }
  .${WRAPS} img { max-width: min(100%, var(${WIDEST}, 100%)) !important; }
  .${WRAPS} :is(table, td, th) { width: auto !important; }
</style>
</head>
<body>${html}</body>
</html>`;
}

/** Finds the href of the nearest anchor enclosing a click target inside a mail frame. */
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

/** Follows an internal fragment jump or opens an external link from a mail frame. */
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
    openLink(href);
  }
}

function findImage(doc: Document, event: Event): HTMLImageElement | undefined {
  return Array.from(doc.images).find((image) => image === event.target);
}

/** Wires load, error, link, press, and keyboard forwarding listeners on a mail iframe document. */
export function attachFrameListeners(
  iframe: HTMLIFrameElement,
  doc: Document,
  callbacks: {
    readonly measure: () => void;
    readonly onImageLoad: (img: HTMLImageElement) => void;
  },
  signal: AbortSignal,
): void {
  const capture = { capture: true, signal };
  doc.addEventListener(
    "load",
    (event) => {
      const image = findImage(doc, event);
      if (image !== undefined) callbacks.onImageLoad(image);
      callbacks.measure();
    },
    capture,
  );
  doc.addEventListener(
    "error",
    (event) => {
      const image = findImage(doc, event);
      if (image !== undefined) hideBrokenImage(image);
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
  doc.addEventListener("pointerdown", dismissOpenMenus, capture);
  doc.addEventListener("scroll", dismissOpenMenus, capture);
  doc.addEventListener(
    "contextmenu",
    (event) => {
      const href = findLinkHref(event.target);
      if (href === null) return;
      const frame = iframe.getBoundingClientRect();
      const x = frame.left + event.clientX;
      const y = frame.top + event.clientY;
      if (openLinkMenu({ href, x, y })) event.preventDefault();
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
