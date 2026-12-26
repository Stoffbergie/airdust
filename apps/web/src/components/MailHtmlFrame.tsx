import { useLayoutEffect, useRef, useState } from "react";

import { readColour } from "../lib/mailColour.ts";
import { type ShownMail, showMailInFrame } from "../lib/mailFrame.ts";
import type { HostLook } from "../lib/mailLook.ts";

interface MailHtmlFrameProps {
  readonly html: string;
  readonly title?: string | undefined;
}

const LOOK_ATTRIBUTES = ["data-theme", "data-appearance"];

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
    underline: style.textDecorationColor,
    canvas: readCanvas(holder.parentElement ?? holder),
    colorScheme: style.colorScheme,
  };
}

/**
 * An HTML mail in a sandboxed frame as tall as the mail, with its remote images. A designed mail
 * keeps its own look on white, and any other mail reads in the type and colours of the app. It is
 * written and measured before the screen is drawn, so it appears at once at its own height.
 */
export function MailHtmlFrame({ html, title = "Email message" }: MailHtmlFrameProps) {
  const holderRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [shown, setShown] = useState<ShownMail>();

  useLayoutEffect(() => {
    const [frame, holder] = [frameRef.current, holderRef.current];
    if (frame === null || holder === null) return;
    let isDesigned = false;
    const onShown = (next: ShownMail) => {
      isDesigned = next.isDesigned;
      setShown(next);
    };
    const readLook = () => readHostLook(holder);
    const show = () => showMailInFrame(frame, { html, readLook }, onShown);
    let leave = show();
    const stopWatching = watchLook(() => {
      if (isDesigned) return;
      leave();
      leave = show();
    });
    return () => {
      stopWatching();
      leave();
    };
  }, [html]);

  return (
    <div
      ref={holderRef}
      style={{ textDecorationColor: "var(--ink-muted)" }}
      className={
        shown?.isDesigned === true
          ? "mt-2 overflow-hidden rounded-[12px] bg-white text-ink"
          : "mt-0.5 text-ink"
      }
    >
      <iframe
        ref={frameRef}
        title={title}
        sandbox="allow-same-origin"
        referrerPolicy="no-referrer"
        className="block w-full border-0"
        style={{ height: shown?.height }}
      />
    </div>
  );
}
