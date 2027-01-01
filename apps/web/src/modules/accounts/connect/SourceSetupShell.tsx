import { Dialog, DialogBackdrop, DialogContent, DialogTitle } from "@ui-sdk/react/dialog";
import type { ReactNode } from "react";

import { useDimmedApp } from "../../../ui/behaviour/overlayScrim.ts";
import { HeaderWords } from "../../../ui/header-words.tsx";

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

/**
 * Modal shell for onboarding, source configuration, and agent setup over the live app. Its top edge
 * stays in one place while steps of different heights replace each other.
 */
export function SourceSetupShell({
  stepIndex,
  totalSteps = 6,
  onClose,
  children,
}: SourceSetupShellProps) {
  const { appearsAtOnce, isInFront } = useDimmedApp(false);
  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next && onClose !== undefined) {
          onClose();
        }
      }}
    >
      {isInFront && (
        <DialogBackdrop className="fixed inset-0 z-50 bg-[var(--backdrop-scrim)] backdrop-blur-[2px]" />
      )}
      <DialogContent
        className={`airdust-setup-dialog airdust-raised fixed inset-x-0 z-50 mx-auto flex h-fit w-[580px] max-w-[calc(100vw-32px)] flex-col overflow-y-auto rounded-[18px] px-[44px] pt-[30px] pb-[28px] shadow-[var(--shadow-modal)] outline-none ${
          appearsAtOnce ? "" : "airdust-dialog-center-enter"
        }`}
      >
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
        <HeaderWords level="window" page="setup" />
        {children}
      </DialogContent>
    </Dialog>
  );
}
