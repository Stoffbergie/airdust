import { Dialog, DialogContent, DialogTitle } from "@ui-sdk/react/dialog";
import type { ReactNode } from "react";

interface SourceSetupShellProps {
  readonly stepIndex?: number | undefined;
  readonly totalSteps?: number | undefined;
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

export function SourceSetupShell({ stepIndex, totalSteps = 5, children }: SourceSetupShellProps) {
  return (
    <Dialog open>
      <DialogContent className="airdust-window fixed inset-0 z-40 m-0 flex h-screen w-screen max-w-none items-center justify-center border-0 p-6 outline-none">
        <DialogTitle className="sr-only">Airdust source setup</DialogTitle>
        <span className="fixed top-[22px] left-6 inline-flex items-center gap-2" aria-hidden="true">
          <span className="h-3 w-3 rounded-full bg-[var(--tl-red)] shadow-[inset_0_0_0_0.5px_rgba(0,0,0,0.14)]" />
          <span className="h-3 w-3 rounded-full bg-[var(--tl-yellow)] shadow-[inset_0_0_0_0.5px_rgba(0,0,0,0.14)]" />
          <span className="h-3 w-3 rounded-full bg-[var(--tl-green)] shadow-[inset_0_0_0_0.5px_rgba(0,0,0,0.14)]" />
        </span>

        <main className="airdust-popover-enter flex h-[704px] max-h-[calc(100vh-48px)] w-[580px] max-w-full flex-col overflow-y-auto rounded-[18px] border border-hairline bg-[var(--sheet-canvas)] px-[52px] pt-[34px] pb-[30px] shadow-[var(--shadow-modal)]">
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
        </main>
      </DialogContent>
    </Dialog>
  );
}
