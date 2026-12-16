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
    <div className="airdust-window fixed inset-0 z-40 flex items-center justify-center p-6">
      <span className="fixed top-[22px] left-6 inline-flex items-center gap-2" aria-hidden>
        <span className="h-3 w-3 rounded-full bg-[#ff5f57] shadow-[inset_0_0_0_0.5px_rgba(0,0,0,0.14)]" />
        <span className="h-3 w-3 rounded-full bg-[#febc2e] shadow-[inset_0_0_0_0.5px_rgba(0,0,0,0.14)]" />
        <span className="h-3 w-3 rounded-full bg-[#28c840] shadow-[inset_0_0_0_0.5px_rgba(0,0,0,0.14)]" />
      </span>

      <main className="flex h-[660px] w-[580px] max-w-full flex-col rounded-[18px] bg-[var(--sheet-canvas)] px-[52px] pt-[34px] pb-[30px] shadow-[0_0_0_1px_rgba(38,53,99,0.09),0_32px_80px_-20px_rgba(22,30,74,0.22)]">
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
    </div>
  );
}
