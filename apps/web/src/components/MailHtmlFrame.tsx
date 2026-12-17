import { useEffect, useRef, useState } from "react";

import { openExternalLink } from "../lib/desktopHost.ts";

interface MailHtmlFrameProps {
  readonly html: string;
}

const FRAME_CSP_WITH_REMOTE =
  "default-src 'none'; img-src data: https:; media-src data: https:; font-src data:; style-src 'unsafe-inline'";

function looksStyledHtml(html: string): boolean {
  return /<(?:table|img|style)\b|background(?:-color)?\s*[:=]|bgcolor=/i.test(html);
}

function buildFrameDocument(html: string, isDarkHost: boolean): string {
  const useLightCard = !isDarkHost || looksStyledHtml(html);
  const bg = useLightCard ? "#ffffff" : "transparent";
  const fg = useLightCard ? "#18181b" : "#f4f4f6";
  const linkColor = useLightCard ? "#2563eb" : "#60a5fa";
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="${FRAME_CSP_WITH_REMOTE}" />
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

/**
 * Sandboxed auto-sizing iframe rendering sanitized HTML emails with settled paint and remote images
 * enabled.
 */
export function MailHtmlFrame({ html }: MailHtmlFrameProps) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [frameState, setFrameState] = useState<{
    readonly html: string;
    readonly height: number;
    readonly settled: boolean;
  }>({ html, height: 180, settled: false });
  const [isDarkHost, setIsDarkHost] = useState(readDarkTheme);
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
    doc.write(buildFrameDocument(html, isDarkHost));
    doc.close();

    const measure = () => {
      const next = Math.max(
        60,
        Math.min(8000, doc.body?.scrollHeight ?? doc.documentElement?.scrollHeight ?? 180),
      );
      setFrameState({ html, height: next, settled: true });
    };
    for (const img of doc.querySelectorAll("img")) {
      if (img.complete && img.naturalWidth === 0) {
        img.style.visibility = "hidden";
      }
    }
    const raf = window.requestAnimationFrame(measure);
    const settleCap = window.setTimeout(measure, 100);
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
        (target as HTMLImageElement).style.visibility = "hidden";
      }
    };
    doc.addEventListener("click", handleClick);
    doc.addEventListener("load", measure, true);
    doc.addEventListener("error", handleError, true);

    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(settleCap);
      observer.disconnect();
      doc.removeEventListener("click", handleClick);
      doc.removeEventListener("load", measure, true);
      doc.removeEventListener("error", handleError, true);
    };
  }, [html, isDarkHost]);

  const isSettled = frameState.html === html && frameState.settled;
  const height = frameState.html === html ? frameState.height : 180;

  return (
    <div className="mt-5">
      <div
        className={
          cardSurface
            ? "overflow-hidden rounded-[12px] border border-hairline bg-white p-5"
            : "overflow-hidden"
        }
      >
        <iframe
          ref={frameRef}
          title="Email message"
          sandbox="allow-same-origin"
          referrerPolicy="no-referrer"
          className={`block w-full border-0 transition-opacity duration-100 ${
            isSettled ? "opacity-100" : "opacity-0"
          }`}
          style={{ height: `${String(height)}px` }}
        />
      </div>
    </div>
  );
}
