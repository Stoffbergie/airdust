import { openExternalLink } from "./desktopHost.ts";

const FRAME_CSP_WITH_REMOTE =
  "default-src 'none'; img-src data: https:; media-src data: https:; font-src data:; style-src 'unsafe-inline'";
const MEASURING_HEIGHT = "60px";

/** Whether a mail sets colours of its own, which only read well on the white it was written for. */
export function looksStyledHtml(html: string): boolean {
  return /<(?:table|img|style)\b|(?:background|color)\s*[:=]/i.test(html);
}

function buildFrameDocument(html: string, isDarkHost: boolean): string {
  const useLightCard = !isDarkHost || looksStyledHtml(html);
  const bg = useLightCard ? "#ffffff" : "transparent";
  const fg = useLightCard ? "#18181b" : "#f4f4f6";
  const linkColor = useLightCard ? "#2563eb" : "#60a5fa";
  const colorScheme = useLightCard ? "light" : "dark";
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="${FRAME_CSP_WITH_REMOTE}" />
<style>
  html { color-scheme: ${colorScheme}; }
  html, body {
    margin: 0;
    padding: 0;
    background: ${bg};
    color: ${fg};
    font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", system-ui, sans-serif;
    font-size: 14.5px;
    line-height: 1.58;
    -webkit-font-smoothing: antialiased;
    overflow-wrap: break-word;
  }
  html { overflow: auto; }
  body { box-sizing: border-box; }
  img { max-width: 100%; height: auto; }
  pre, code { white-space: pre-wrap; }
  a { color: ${linkColor}; }
  blockquote {
    margin: 12px 0;
    padding-left: 12px;
    border-left: 2px solid rgba(128, 128, 128, 0.35);
    opacity: 0.85;
  }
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

/**
 * Writes a mail into its sandboxed frame and keeps the frame as tall as the mail. Links open
 * outside or jump within the mail, and keys reach the app as if the mail were part of the page.
 */
export function showMailInFrame(
  iframe: HTMLIFrameElement,
  mail: { readonly html: string; readonly isDarkHost: boolean },
  onHeight: (height: number) => void,
): () => void {
  const doc = iframe.contentDocument;
  if (doc === null) return () => undefined;
  doc.open();
  doc.write(buildFrameDocument(mail.html, mail.isDarkHost));
  doc.close();
  for (const image of doc.querySelectorAll("img")) {
    if (image.complete && image.naturalWidth === 0) hideBrokenImage(image);
  }

  const measure = () => onHeight(measureContentHeight(iframe, doc));
  const frameRequest = window.requestAnimationFrame(measure);
  const settleCap = window.setTimeout(measure, 100);
  const observer = new ResizeObserver(measure);
  observer.observe(doc.body);

  const listeners = new AbortController();
  const capture = { capture: true, signal: listeners.signal };
  doc.addEventListener("load", measure, capture);
  doc.addEventListener(
    "error",
    (event) => {
      const image = Array.from(doc.images).find((candidate) => candidate === event.target);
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
  doc.addEventListener(
    "keydown",
    (event) => {
      const wasHandled = !iframe.dispatchEvent(new KeyboardEvent("keydown", event));
      if (wasHandled) event.preventDefault();
    },
    capture,
  );

  return () => {
    window.cancelAnimationFrame(frameRequest);
    window.clearTimeout(settleCap);
    observer.disconnect();
    listeners.abort();
  };
}
