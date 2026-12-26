import { useEffect, useRef, useState } from "react";

import { toFileUrl } from "./messageFiles.ts";

const PDF_VIEWER_ORIGIN = "chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai";

/** What the viewer is drawn with in the Mac app. A browser leaves these alone. */
const VIEWER_COLOURS = {
  ground: "color-mix(in oklab, var(--ink) 4%, var(--sheet-canvas))",
  side: "var(--sheet-canvas)",
  line: "var(--hairline-strong)",
  ink: "var(--ink)",
  muted: "var(--ink-muted)",
};

let pixel: CanvasRenderingContext2D | null = null;

function readPixelContext(): CanvasRenderingContext2D | null {
  if (pixel !== null) return pixel;
  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  pixel = canvas.getContext("2d", { willReadFrequently: true });
  return pixel;
}

function paintHex(computed: string, behind: string): string {
  const ctx = readPixelContext();
  if (ctx === null) return "000000";
  ctx.clearRect(0, 0, 1, 1);
  ctx.fillStyle = behind;
  ctx.fillRect(0, 0, 1, 1);
  ctx.fillStyle = computed;
  ctx.fillRect(0, 0, 1, 1);
  const [red = 0, green = 0, blue = 0] = ctx.getImageData(0, 0, 1, 1).data;
  return [red, green, blue].map((part) => part.toString(16).padStart(2, "0")).join("");
}

/** Works out colours of the theme as the six digits the viewer can be given. */
function readThemeColours(): Record<string, string> {
  const probe = document.createElement("span");
  document.body.append(probe);
  probe.style.color = VIEWER_COLOURS.side;
  const sideComputed = getComputedStyle(probe).color;
  const colours = Object.entries(VIEWER_COLOURS).map(([name, value]) => {
    probe.style.color = value;
    return [name, paintHex(getComputedStyle(probe).color, sideComputed)];
  });
  probe.remove();
  return Object.fromEntries(colours) as Record<string, string>;
}

function readThemeKey(): string {
  return new URLSearchParams({ view: "Fit", ...readThemeColours() }).toString();
}

function buildPdfUrl(itemId: string, partId: string, themeKey: string, page?: number): string {
  const prefix = page !== undefined && page > 1 ? `page=${String(page)}&` : "";
  return `${toFileUrl(itemId, partId, "whole")}#${prefix}${themeKey}`;
}

/** Keeps the PDF viewer URL aligned with live theme and OS appearance changes in the desktop app. */
export function usePdfAddress(
  itemId: string,
  partId: string,
  currentPageRef: { readonly current: number | undefined },
  isDesktop: boolean,
): { readonly address: string; readonly themeKey: string } {
  const [state, setState] = useState(() => {
    const themeKey = readThemeKey();
    return { themeKey, address: buildPdfUrl(itemId, partId, themeKey) };
  });

  useEffect(() => {
    if (!isDesktop) return;
    let rafId = 0;
    const sync = () => {
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        const nextKey = readThemeKey();
        setState((current) =>
          current.themeKey === nextKey
            ? current
            : {
                themeKey: nextKey,
                address: buildPdfUrl(itemId, partId, nextKey, currentPageRef.current),
              },
        );
      });
    };
    const observer = new MutationObserver(sync);
    observer.observe(document.documentElement, { attributes: true });
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    media.addEventListener("change", sync);
    return () => {
      cancelAnimationFrame(rafId);
      observer.disconnect();
      media.removeEventListener("change", sync);
    };
  }, [itemId, partId, currentPageRef, isDesktop]);

  return state;
}

type PdfMessage =
  | { readonly kind: "pdf-close" }
  | { readonly kind: "pdf-page"; readonly page: number; readonly count: number };

function parsePdfMessage(origin: string, data: unknown): PdfMessage | undefined {
  if (origin !== PDF_VIEWER_ORIGIN || typeof data !== "object" || data === null) return undefined;
  const { kind, page, count } = data as Record<string, unknown>;
  if (kind === "pdf-close") return { kind: "pdf-close" };
  if (kind === "pdf-page" && typeof page === "number" && typeof count === "number" && count > 0) {
    return { kind: "pdf-page", page, count };
  }
  return undefined;
}

function shouldKeepCurrentFocus(
  isThemeReload: boolean,
  userMovedFocus: boolean,
  initialActive: Element | null,
): boolean {
  if (userMovedFocus) return true;
  const active = document.activeElement;
  if (isThemeReload) {
    return active instanceof HTMLButtonElement || active instanceof HTMLAnchorElement;
  }
  return initialActive !== null && active !== initialActive;
}

/** Follows which page the viewer shows, and closes when Escape is pressed inside it. */
export function usePdfPage(
  onClose: () => void,
  isEnabled: boolean,
  themeKey: string,
): { page: number; count: number } | undefined {
  const [shown, setShown] = useState<{ page: number; count: number }>();
  const onCloseRef = useRef(onClose);
  const prevThemeKeyRef = useRef(themeKey);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);
  useEffect(() => {
    if (!isEnabled) return;
    const isThemeReload = prevThemeKeyRef.current !== themeKey;
    prevThemeKeyRef.current = themeKey;
    let hasFocus = false;
    let userMovedFocus = false;
    let initialActive: Element | null = null;
    const rafId = requestAnimationFrame(() => {
      initialActive = document.activeElement;
    });
    const markMoved = () => {
      userMovedFocus = true;
    };
    const onMessage = ({ origin, data, source }: MessageEvent) => {
      const message = parsePdfMessage(origin, data);
      if (message === undefined) return;
      if (message.kind === "pdf-close") {
        onCloseRef.current();
        return;
      }
      const { page, count } = message;
      setShown((current) =>
        current?.page === page && current.count === count ? current : { page, count },
      );
      if (hasFocus) return;
      hasFocus = true;
      if (shouldKeepCurrentFocus(isThemeReload, userMovedFocus, initialActive)) return;
      (source as Window | null)?.focus();
    };
    window.addEventListener("keydown", markMoved, true);
    window.addEventListener("pointerdown", markMoved, true);
    window.addEventListener("message", onMessage);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener("keydown", markMoved, true);
      window.removeEventListener("pointerdown", markMoved, true);
      window.removeEventListener("message", onMessage);
    };
  }, [isEnabled, themeKey]);
  return isEnabled ? shown : undefined;
}
