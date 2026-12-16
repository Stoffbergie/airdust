import { useEffect, useRef, useState } from "react";

import { openExternalLink } from "../lib/desktopHost.ts";

interface MailHtmlFrameProps {
  readonly html: string;
}

const FRAME_CSP_LOCAL_ONLY =
  "default-src 'none'; img-src data:; media-src data:; font-src data:; style-src 'unsafe-inline'";
const FRAME_CSP_WITH_REMOTE =
  "default-src 'none'; img-src data: https:; media-src data: https:; font-src data:; style-src 'unsafe-inline'";

function hasRemoteMedia(html: string): boolean {
  return (
    /(?:src|background)\s*=\s*["']https:\/\//i.test(html) || /url\(\s*["']?https:\/\//i.test(html)
  );
}

function looksStyledHtml(html: string): boolean {
  return /<(?:table|img|style)\b|background(?:-color)?\s*[:=]|bgcolor=/i.test(html);
}

function buildFrameDocument(html: string, isDarkHost: boolean, allowRemoteImages: boolean): string {
  const csp = allowRemoteImages ? FRAME_CSP_WITH_REMOTE : FRAME_CSP_LOCAL_ONLY;
  const useLightCard = !isDarkHost || looksStyledHtml(html);
  const bg = useLightCard ? "#ffffff" : "transparent";
  const fg = useLightCard ? "#18181b" : "#f4f4f6";
  const linkColor = useLightCard ? "#2563eb" : "#60a5fa";
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="${csp}" />
<style>
  html, body {
    margin: 0;
    padding: 0;
    background: ${bg};
    color: ${fg};
    font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", system-ui, sans-serif;
    font-size: 14.5px;
    line-height: 1.58;
    -webkit-font-smoothing: antialiased;
    overflow-x: hidden;
    overflow-wrap: anywhere;
    word-break: break-word;
  }
  body { box-sizing: border-box; }
  img { max-width: 100%; height: auto; }
  table { max-width: 100% !important; }
  pre, code { white-space: pre-wrap; overflow-wrap: anywhere; }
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

function findAnchorHref(target: EventTarget | null): string | null {
  if (target === null || !("closest" in target) || typeof target.closest !== "function") {
    return null;
  }
  const anchor = (target as { readonly closest: (sel: string) => Element | null }).closest("a");
  return anchor?.getAttribute("href") ?? null;
}

function readDarkTheme(): boolean {
  if (typeof document === "undefined") return false;
  const themed =
    document.documentElement.dataset["theme"] ??
    document.querySelector("[data-theme]")?.getAttribute("data-theme");
  return themed === "cold-carbon";
}

/** Sandboxed auto-sizing iframe that renders sanitized HTML emails safely with external links. */
export function MailHtmlFrame({ html }: MailHtmlFrameProps) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(260);
  const [isDarkHost, setIsDarkHost] = useState(readDarkTheme);
  const [loadedRemoteForHtml, setLoadedRemoteForHtml] = useState<string | null>(null);
  const remotePresent = hasRemoteMedia(html);
  const allowRemoteImages = loadedRemoteForHtml === html;
  const cardSurface = isDarkHost && looksStyledHtml(html);

  useEffect(() => {
    const target = document.querySelector("[data-theme]") ?? document.documentElement;
    const syncTheme = () => setIsDarkHost(readDarkTheme());
    syncTheme();
    const observer = new MutationObserver(syncTheme);
    observer.observe(target, { attributes: true, attributeFilter: ["data-theme"] });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const iframe = frameRef.current;
    if (iframe === null) return;
    const doc = iframe.contentDocument;
    if (doc === null) return;
    doc.open();
    doc.write(buildFrameDocument(html, isDarkHost, allowRemoteImages));
    doc.close();

    const measure = () => {
      const next = Math.max(
        60,
        Math.min(8000, doc.body?.scrollHeight ?? doc.documentElement?.scrollHeight ?? 260),
      );
      setHeight(next);
    };
    for (const img of doc.querySelectorAll("img")) {
      const src = img.getAttribute("src") ?? "";
      if (!allowRemoteImages && /^https:\/\//i.test(src)) {
        img.style.display = "none";
      } else if (img.complete && img.naturalWidth === 0) {
        img.style.display = "none";
      }
    }
    measure();
    const observer = new ResizeObserver(measure);
    if (doc.body !== null) observer.observe(doc.body);
    const handleClick = (event: MouseEvent) => {
      const href = findAnchorHref(event.target);
      if (href === null) return;
      event.preventDefault();
      openExternalLink(href);
    };
    const handleError = (event: Event) => {
      const target = event.target;
      if (target !== null && "tagName" in target && target.tagName === "IMG" && "style" in target) {
        (target as HTMLImageElement).style.display = "none";
        measure();
      }
    };
    doc.addEventListener("click", handleClick);
    doc.addEventListener("load", measure, true);
    doc.addEventListener("error", handleError, true);

    return () => {
      observer.disconnect();
      doc.removeEventListener("click", handleClick);
      doc.removeEventListener("load", measure, true);
      doc.removeEventListener("error", handleError, true);
    };
  }, [html, isDarkHost, allowRemoteImages]);

  return (
    <div className="mt-5">
      {remotePresent && !allowRemoteImages && (
        <div className="mb-2.5 flex items-center justify-between rounded-[8px] border border-hairline bg-surface-subtle px-3 py-1.5 text-[12px] text-ink-muted">
          <span>Remote images hidden for privacy</span>
          <button
            type="button"
            onClick={() => setLoadedRemoteForHtml(html)}
            className="cursor-pointer font-semibold text-ink hover:underline"
          >
            Load images
          </button>
        </div>
      )}
      <div
        className={
          cardSurface
            ? "overflow-hidden rounded-[12px] border border-hairline bg-white p-5"
            : "overflow-hidden"
        }
      >
        <iframe
          key={allowRemoteImages ? "remote" : "local"}
          ref={frameRef}
          title="Email message"
          sandbox="allow-same-origin"
          referrerPolicy="no-referrer"
          className="block w-full border-0"
          style={{ height: `${String(height)}px` }}
        />
      </div>
    </div>
  );
}
