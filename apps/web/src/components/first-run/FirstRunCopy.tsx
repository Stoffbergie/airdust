import { DialogTitle } from "@ui-sdk/react/dialog";
import type { CSSProperties, ReactNode } from "react";

interface FirstRunCopyProps {
  readonly title: string;
  readonly subtitle: string;
  readonly children: ReactNode;
}

/** What a step says, and under it what the person can do. The parts come in one after another. */
export function FirstRunCopy({ title, subtitle, children }: FirstRunCopyProps) {
  return (
    <div>
      <DialogTitle className="first-run-title first-run-enter">{title}</DialogTitle>
      <p
        aria-live="polite"
        className="first-run-subtitle first-run-enter"
        style={{ "--delay": "0.08s" } as CSSProperties}
      >
        {subtitle}
      </p>
      <div
        className="first-run-actions first-run-enter"
        style={{ "--delay": "0.16s" } as CSSProperties}
      >
        {children}
      </div>
    </div>
  );
}
