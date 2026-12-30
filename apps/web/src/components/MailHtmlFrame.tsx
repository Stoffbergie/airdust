import { useLayoutEffect, useRef, useState } from "react";

import { readColour } from "../lib/mailColour.ts";
import { showMailInFrame } from "../lib/mailFrame.ts";
import type { HostLook } from "../lib/mailTheme.ts";

interface MailHtmlFrameProps {
  readonly html: string;
  readonly title?: string | undefined;
  /** Whether the mails it repeats are in the conversation already, so that they start folded. */
  readonly foldsHistory?: boolean | undefined;
}

const LOOK_ATTRIBUTES = ["data-theme", "data-appearance"];
const HOLDER_COLOURS = {
  textDecorationColor: "var(--ink-muted)",
  caretColor: "var(--ink-secondary)",
  outlineColor: "var(--hairline-strong)",
};

function watchLook(onChange: () => void): () => void {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: LOOK_ATTRIBUTES,
  });
  return () => observer.disconnect();
}

function readCanvas(element: HTMLElement): string {
  const { backgroundColor } = window.getComputedStyle(element);
  const isOpaque = readColour(backgroundColor)?.alpha === 1;
  if (isOpaque || element.parentElement === null) return backgroundColor;
  return readCanvas(element.parentElement);
}

function readHostLook(holder: HTMLElement): HostLook {
  const style = window.getComputedStyle(holder);
  return {
    fontFamily: style.fontFamily,
    ink: style.color,
    secondary: style.caretColor,
    muted: style.textDecorationColor,
    line: style.outlineColor,
    canvas: readCanvas(holder),
  };
}

/**
 * An HTML mail in a sandboxed frame as tall as the mail, with its remote images, in the type and
 * colours of the app. It is written and measured before the screen is drawn, so it appears at once
 * at its own height.
 */
export function MailHtmlFrame(props: MailHtmlFrameProps) {
  const { html, title = "Email message", foldsHistory = false } = props;
  const holderRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const isFoldedRef = useRef(true);
  const [height, setHeight] = useState<number>();

  useLayoutEffect(() => {
    const [frame, holder] = [frameRef.current, holderRef.current];
    if (frame === null || holder === null) return;
    const show = () => {
      const onChange = (isFolded: boolean) => {
        isFoldedRef.current = isFolded;
      };
      const history = foldsHistory ? { isFolded: isFoldedRef.current, onChange } : undefined;
      return showMailInFrame(frame, html, readHostLook(holder), {
        onHeight: setHeight,
        onOutdated: showAgain,
        history,
      });
    };
    let leave = show();
    function showAgain(): void {
      leave();
      leave = show();
    }
    const stopWatching = watchLook(showAgain);
    return () => {
      stopWatching();
      leave();
    };
  }, [html, foldsHistory]);

  return (
    <div ref={holderRef} style={HOLDER_COLOURS} className="overflow-hidden text-ink">
      <iframe
        ref={frameRef}
        title={title}
        sandbox="allow-same-origin"
        referrerPolicy="no-referrer"
        className="block w-full border-0 [color-scheme:light]"
        style={{ height }}
      />
    </div>
  );
}
