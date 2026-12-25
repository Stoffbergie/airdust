import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { looksStyledHtml, showMailInFrame } from "../lib/mailFrame.ts";

interface MailHtmlFrameProps {
  readonly html: string;
  readonly title?: string | undefined;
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
 * Sandboxed auto-sizing iframe rendering sanitized HTML emails with remote images enabled. The mail
 * is written and measured before the screen is drawn, so it appears at once at its own height.
 */
export function MailHtmlFrame({ html, title = "Email message", onSettled }: MailHtmlFrameProps) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [measured, setMeasured] = useState<{ readonly html: string; readonly height: number }>();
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

  useLayoutEffect(() => {
    if (frameRef.current === null) return;
    return showMailInFrame(frameRef.current, { html, isDarkHost }, (height) =>
      setMeasured({ html, height }),
    );
  }, [html, isDarkHost]);

  const isSettled = measured?.html === html;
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
          className="block w-full border-0"
          style={{ height: measured?.height }}
        />
      </div>
    </div>
  );
}
