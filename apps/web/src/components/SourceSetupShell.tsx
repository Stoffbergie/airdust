import { Dialog, DialogBackdrop, DialogContent, DialogTitle } from "@ui-sdk/react/dialog";
import type { ReactNode } from "react";

interface SourceSetupShellProps {
  readonly stepIndex?: number | undefined;
  readonly totalSteps?: number | undefined;
  readonly onClose?: (() => void) | undefined;
  readonly children: ReactNode;
}

function stepClass(index: number, current: number): string {
  if (index === current) {
    return "bg-accent";
  }
  if (index < current) {
    return "bg-accent/45";
  }
  return "bg-hairline-strong";
}

/** Centered modal shell for onboarding, source configuration, and agent setup over the live app. */
export function SourceSetupShell({
  stepIndex,
  totalSteps = 6,
  onClose,
  children,
}: SourceSetupShellProps) {
  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next && onClose !== undefined) {
          onClose();
        }
      }}
    >
      <DialogBackdrop className="airdust-backdrop-enter fixed inset-0 z-50 bg-[var(--backdrop-scrim)] backdrop-blur-[2px]" />
      <DialogContent className="airdust-dialog-center-enter fixed inset-0 z-50 m-auto flex h-fit max-h-[calc(100vh-48px)] w-[580px] max-w-[calc(100vw-32px)] flex-col overflow-y-auto rounded-[18px] border border-hairline bg-[var(--sheet-canvas)] px-[44px] pt-[30px] pb-[28px] text-ink shadow-[var(--shadow-modal)] outline-none">
        <DialogTitle className="sr-only">Airdust setup</DialogTitle>
        {stepIndex !== undefined && (
          <div
            className="mb-4 flex gap-1.5"
            aria-label={`Step ${String(stepIndex + 1)} of ${String(totalSteps)}`}
          >
            {Array.from({ length: totalSteps }, (_, idx) => (
              <span
                key={`step-${String(idx)}`}
                className={`h-[2.5px] w-[30px] rounded-full ${stepClass(idx, stepIndex)}`}
              />
            ))}
          </div>
        )}
        {children}
      </DialogContent>
    </Dialog>
  );
}
