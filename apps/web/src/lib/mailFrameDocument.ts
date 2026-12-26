import { openExternalLink } from "./desktopHost.ts";
import type { HostFonts } from "./mailFonts.ts";
import type { StyleChange } from "./mailInk.ts";
import type { MailPart } from "./mailParts.ts";
import { ROOMY_MAIL_CSS } from "./mailRoomy.ts";

const PLAIN_DATA_KEYS = [
  "ownFont",
  "ownLine",
  "plainBefore",
  "plainAfter",
  "plainBeforeBg",
  "plainAfterBg",
  "plainBeforeShadow",
  "plainAfterShadow",
  "plainFirstLetter",
  "plainFirstLetterBg",
  "plainFirstLetterShadow",
  "plainFirstLine",
  "plainFirstLineBg",
  "plainFirstLineShadow",
  "plainMarker",
  "darkBack",
] as const;

/** Captures inline styles and data attributes touched by plain mode so reset restores originals. */
export function capturePlainReset(
  doc: Document,
  plainParts: ReadonlyArray<MailPart>,
  changes: ReadonlyArray<StyleChange>,
): () => void {
  const savedStyles = new Map<HTMLElement, string | null>();
  const saveStyle = (el: HTMLElement) => {
    if (!savedStyles.has(el)) savedStyles.set(el, el.getAttribute("style"));
  };
  saveStyle(doc.documentElement);
  saveStyle(doc.body);
  for (const [el] of changes) saveStyle(el);
  const marked: Array<HTMLElement> = [];
  for (const { element } of plainParts) {
    if (element.dataset["darkBack"] === "1") saveStyle(element);
    if (PLAIN_DATA_KEYS.some((key) => element.dataset[key] !== undefined)) marked.push(element);
  }
  return () => {
    delete doc.documentElement.dataset["look"];
    for (const [el, prev] of savedStyles) {
      if (prev === null) el.removeAttribute("style");
      else el.setAttribute("style", prev);
    }
    for (const el of marked) {
      for (const key of PLAIN_DATA_KEYS) delete el.dataset[key];
    }
  };
}

const FRAME_CSP_PREFIX =
  "default-src 'none'; img-src data: https:; media-src data: https:; style-src 'unsafe-inline'";
const MEASURING_HEIGHT = "60px";
const OWN_FONT =
  'pre, code, tt, kbd, samp, [data-own-font], [style*="wingdings" i], [style*="webdings" i], [style*="symbol" i], [face*="wingdings" i], [face*="webdings" i], [face*="symbol" i]';
const HIGH_SPEC = 'html[data-look="plain"]:not(#_a#_b#_c)';

const PLAIN_MAIL_CSS = `
  html[data-look="plain"] body {
    font-size: 15px;
    line-height: 1.6 !important;
    letter-spacing: -0.003em;
  }
  ${HIGH_SPEC} body :not(${OWN_FONT}) {
    font-family: inherit !important;
  }
  html[data-look="plain"] body :not(${OWN_FONT}):not([data-own-line]) {
    line-height: inherit !important;
  }
  ${HIGH_SPEC} [data-plain-before]::before {
    color: var(--airdust-before-ink) !important;
    -webkit-text-fill-color: var(--airdust-before-ink) !important;
  }
  ${HIGH_SPEC} [data-plain-after]::after {
    color: var(--airdust-after-ink) !important;
    -webkit-text-fill-color: var(--airdust-after-ink) !important;
  }
  ${HIGH_SPEC} [data-plain-before-bg]::before {
    background: none !important;
  }
  ${HIGH_SPEC} [data-plain-after-bg]::after {
    background: none !important;
  }
  ${HIGH_SPEC} [data-plain-before-shadow]::before {
    text-shadow: none !important;
  }
  ${HIGH_SPEC} [data-plain-after-shadow]::after {
    text-shadow: none !important;
  }
  ${HIGH_SPEC} [data-plain-first-letter]::first-letter {
    color: var(--airdust-first-letter-ink) !important;
    -webkit-text-fill-color: var(--airdust-first-letter-ink) !important;
  }
  ${HIGH_SPEC} [data-plain-first-line]::first-line {
    color: var(--airdust-first-line-ink) !important;
    -webkit-text-fill-color: var(--airdust-first-line-ink) !important;
  }
  ${HIGH_SPEC} [data-plain-first-letter-bg]::first-letter {
    background: none !important;
  }
  ${HIGH_SPEC} [data-plain-first-line-bg]::first-line {
    background: none !important;
  }
  ${HIGH_SPEC} [data-plain-first-letter-shadow]::first-letter {
    text-shadow: none !important;
  }
  ${HIGH_SPEC} [data-plain-first-line-shadow]::first-line {
    text-shadow: none !important;
  }
  ${HIGH_SPEC} [data-plain-marker]::marker {
    color: var(--airdust-marker-ink) !important;
  }
  html[data-look="plain"] :where(input, textarea)::placeholder {
    color: currentColor !important;
    opacity: 0.72 !important;
  }
  :where(html[data-look="plain"]) :where(p, ul, ol) { margin: 0 0 10px; }
  html[data-look="plain"] :where(body > :last-child) { margin-bottom: 0; }`;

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

/** Builds the sandboxed HTML document rendered inside a mail iframe. */
export function buildFrameDocument(html: string, fonts: HostFonts): string {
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
    openExternalLink(href);
  }
}

/** Wires load, error, link-click, and keyboard forwarding listeners on a mail iframe document. */
export function attachFrameListeners(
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
