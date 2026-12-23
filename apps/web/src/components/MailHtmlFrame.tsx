import { useEffect, useRef, useState } from "react";

import { looksStyledHtml, showMailInFrame } from "../lib/mailFrame.ts";

interface MailHtmlFrameProps {
  readonly html: string;
  readonly title?: string | undefined;
  /** How tall it is until its contents have been measured. */
  readonly firstHeight?: number | undefined;
  readonly onSettled?: (() => void) | undefined;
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
export function MailHtmlFrame({
  html,
  title = "Email message",
  firstHeight = 180,
  onSettled,
}: MailHtmlFrameProps) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [frameState, setFrameState] = useState<{
    readonly html: string;
    readonly height: number;
    readonly settled: boolean;
  }>({ html, height: firstHeight, settled: false });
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
    if (frameRef.current === null) return;
    return showMailInFrame(frameRef.current, { html, isDarkHost }, (height) =>
      setFrameState({ html, height, settled: true }),
    );
  }, [html, isDarkHost]);

  const isSettled = frameState.html === html && frameState.settled;
  const height = frameState.html === html ? frameState.height : firstHeight;
  useEffect(() => {
    if (isSettled) onSettled?.();
  }, [isSettled, onSettled]);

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
          title={title}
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
