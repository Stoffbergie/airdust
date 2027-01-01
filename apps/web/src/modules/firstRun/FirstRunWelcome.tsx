import { DialogTitle } from "@ui-sdk/react/dialog";
import { type CSSProperties, useEffect, useRef, useState } from "react";

import { SourceBrandIcon } from "../../ui/icons/source-brand-icon.tsx";
import { FirstRunButton } from "./FirstRunButton.tsx";

const BUTTON_REVEAL_MS = 2_200;
const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

const APPS = [
  { kind: "teams", x: -300, y: -92, turn: -24, size: 1.5 },
  { kind: "calendar", x: -352, y: 34, turn: 18, size: 0.7 },
  { kind: "notes", x: -262, y: 136, turn: -16, size: 1.3 },
  { kind: "mail", x: 0, y: -212, turn: 14, size: 0.8 },
  { kind: "whatsapp", x: 300, y: -92, turn: 20, size: 1.4 },
  { kind: "slack", x: 352, y: 34, turn: -14, size: 0.7 },
  { kind: "reminders", x: 262, y: 136, turn: 16, size: 1.2 },
] as const;

function late(delay: string): CSSProperties {
  return { "--delay": delay } as CSSProperties;
}

/** The first screen: the apps Airdust brings together drift in and settle around the dust. */
export function FirstRunWelcome({ onStart }: { readonly onStart: () => void }) {
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(
    () => window.matchMedia(REDUCED_MOTION_QUERY).matches,
  );
  const [hasElapsed, setHasElapsed] = useState(false);
  const actionsRef = useRef<HTMLDivElement>(null);
  const isReady = prefersReducedMotion || hasElapsed;

  useEffect(() => {
    const query = window.matchMedia(REDUCED_MOTION_QUERY);
    const handleChange = (event: MediaQueryListEvent) => setPrefersReducedMotion(event.matches);
    query.addEventListener("change", handleChange);
    return () => query.removeEventListener("change", handleChange);
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => setHasElapsed(true), BUTTON_REVEAL_MS);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (isReady) {
      actionsRef.current?.querySelector<HTMLElement>("[data-first-run-main]")?.focus();
    }
  }, [isReady]);

  return (
    <div className="first-run-welcome">
      <div className="first-run-apps" aria-hidden="true">
        {APPS.map(({ kind, x, y, turn, size }) => {
          const from = { "--x": x, "--y": y, "--turn": `${String(turn)}deg`, "--size": size };
          return (
            <span key={kind} style={from as CSSProperties}>
              <SourceBrandIcon kind={kind} size={68} />
            </span>
          );
        })}
      </div>
      <DialogTitle className="first-run-title first-run-enter" style={late("1.9s")}>
        Clear the air.
      </DialogTitle>
      <p className="first-run-subtitle first-run-enter" style={late("2.05s")}>
        Your mail, chats and calendar, in one quiet place.
      </p>
      <div ref={actionsRef} className="first-run-actions first-run-enter" style={late("2.2s")}>
        <FirstRunButton isMain isDisabled={!isReady} onClick={onStart}>
          Get started
        </FirstRunButton>
      </div>
    </div>
  );
}
