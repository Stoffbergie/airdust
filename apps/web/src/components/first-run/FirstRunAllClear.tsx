import { DialogTitle } from "@ui-sdk/react/dialog";
import { type CSSProperties, useEffect, useEffectEvent, useState } from "react";

import type { useAirdustWorkspace } from "../../lib/useAirdustWorkspace.ts";
import { FirstRunAppPreview } from "./FirstRunAppPreview.tsx";
import { SkyButton } from "./SkyButton.tsx";

type Workspace = ReturnType<typeof useAirdustWorkspace>;

interface FirstRunAllClearProps {
  readonly ws: Workspace;
  readonly onDone: () => void;
}

function formatInboxSubtitle(count: number): string {
  if (count === 0) return "Nothing needs you right now. Your inbox is clear.";
  if (count === 1) return "1 thing needs you today. The rest is already settled.";
  return `${count.toLocaleString("en-US")} things need you today. The rest is already settled.`;
}

/** Step 10: morning sky celebration with real inbox count and app grow-in into the inbox. */
export function FirstRunAllClear({ ws, onDone }: FirstRunAllClearProps) {
  const [isOpening, setIsOpening] = useState(false);
  const finish = useEffectEvent(onDone);

  useEffect(() => {
    if (!isOpening) return;
    const isReduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const timer = window.setTimeout(finish, isReduced ? 40 : 720);
    return () => window.clearTimeout(timer);
  }, [isOpening]);

  return (
    <div className={`first-run-clear ${isOpening ? "is-opening" : ""}`}>
      <header className="first-run-clear-top">
        <DialogTitle className="first-run-title first-run-clear-title first-run-enter">
          All clear.
        </DialogTitle>
        <p
          className="first-run-subtitle first-run-enter"
          style={{ "--delay": "0.08s" } as CSSProperties}
        >
          {formatInboxSubtitle(ws.inboxItems.length)}
        </p>
        <div
          className="first-run-actions first-run-clear-actions first-run-enter"
          style={{ "--delay": "0.16s" } as CSSProperties}
        >
          <SkyButton isMain isDisabled={isOpening} onClick={() => setIsOpening(true)}>
            Open your inbox
          </SkyButton>
        </div>
      </header>
      <FirstRunAppPreview ws={ws} variant="clear" isExpanding={isOpening} />
    </div>
  );
}
