import { DialogTitle } from "@ui-sdk/react/dialog";
import { type CSSProperties, useEffect, useEffectEvent, useRef, useState } from "react";

import type { useAirdustWorkspace } from "../../workspace/useAirdustWorkspace.ts";
import { FirstRunAppPreview } from "./FirstRunAppPreview.tsx";
import { FirstRunButton } from "./FirstRunButton.tsx";

type Workspace = ReturnType<typeof useAirdustWorkspace>;

interface FirstRunAllClearProps {
  readonly ws: Workspace;
  readonly onDone: () => Promise<boolean>;
}

function formatInboxSubtitle(count: number): string {
  if (count === 0) return "Nothing needs you right now. Your inbox is clear.";
  if (count === 1) return "1 thing needs you today. The rest is already settled.";
  return `${count.toLocaleString("en-US")} things need you today. The rest is already settled.`;
}

/** Step 10: all the dust is on the ball, with the real inbox count and app grow-in into the inbox. */
export function FirstRunAllClear({ ws, onDone }: FirstRunAllClearProps) {
  const [isOpening, setIsOpening] = useState(false);
  const openButtonRef = useRef<HTMLButtonElement>(null);
  const finish = useEffectEvent(onDone);

  useEffect(() => {
    if (!isOpening) return;
    let isCurrent = true;
    const isReduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const timer = window.setTimeout(
      () => {
        void finish()
          .catch(() => false)
          .then((ok) => {
            if (!isCurrent || ok) return;
            setIsOpening(false);
            window.requestAnimationFrame(() => openButtonRef.current?.focus());
          });
      },
      isReduced ? 40 : 720,
    );
    return () => {
      isCurrent = false;
      window.clearTimeout(timer);
    };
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
          {formatInboxSubtitle(ws.snapshot?.openInboxCount ?? ws.inboxItems.length)}
        </p>
        <div
          className="first-run-actions first-run-clear-actions first-run-enter"
          style={{ "--delay": "0.16s" } as CSSProperties}
        >
          <FirstRunButton
            buttonRef={openButtonRef}
            isMain
            isDisabled={isOpening}
            onClick={() => setIsOpening(true)}
          >
            Open your chats
          </FirstRunButton>
        </div>
      </header>
      <FirstRunAppPreview ws={ws} variant="clear" isExpanding={isOpening} />
    </div>
  );
}
