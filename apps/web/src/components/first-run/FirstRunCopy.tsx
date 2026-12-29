import { DialogTitle } from "@ui-sdk/react/dialog";
import type { CSSProperties, ReactNode } from "react";

interface FirstRunCopyProps {
  readonly title: string;
  readonly subtitle: string;
  /** What to do elsewhere, one after the other. */
  readonly steps?: ReadonlyArray<string> | undefined;
  readonly children: ReactNode;
}

/** What a step says, and under it what the person can do. The parts come in one after another. */
export function FirstRunCopy({ title, subtitle, steps, children }: FirstRunCopyProps) {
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
      {steps !== undefined && (
        <ol
          className="first-run-todo first-run-enter"
          style={{ "--delay": "0.12s" } as CSSProperties}
        >
          {steps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
      )}
      <div
        className="first-run-actions first-run-enter"
        style={{ "--delay": "0.16s" } as CSSProperties}
      >
        {children}
      </div>
    </div>
  );
}
