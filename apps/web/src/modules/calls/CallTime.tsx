// @effect-diagnostics globalDate:off
import { useEffect, useState } from "react";

function describeElapsed(sinceMs: number): string {
  const seconds = Math.max(0, Math.floor((Date.now() - sinceMs) / 1000));
  const parts = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60];
  const shown = parts[0] === 0 ? parts.slice(1) : parts;
  return shown.map((part, index) => String(part).padStart(index === 0 ? 1 : 2, "0")).join(":");
}

/** How long the call has been going on. */
export function CallTime({ sinceMs }: { readonly sinceMs: number }) {
  const [text, setText] = useState(() => describeElapsed(sinceMs));
  useEffect(() => {
    const timer = window.setInterval(() => setText(describeElapsed(sinceMs)), 1000);
    return () => window.clearInterval(timer);
  }, [sinceMs]);
  return <span className="text-[13px] text-ink-muted tabular-nums">{text}</span>;
}
