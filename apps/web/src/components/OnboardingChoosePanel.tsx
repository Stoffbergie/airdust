import type { SourceSetupId } from "../lib/workspaceTypes.ts";
import { SourceSetupShell } from "./SourceSetupShell.tsx";

interface OnboardingChoosePanelProps {
  readonly onSelectStep: (step: SourceSetupId) => void;
  readonly onSkip: () => void;
}

const CORE_SOURCES: ReadonlyArray<{
  readonly id: SourceSetupId;
  readonly name: string;
  readonly meta: string;
}> = [
  { id: "mail", name: "Apple Mail", meta: "2 accounts" },
  { id: "teams", name: "Microsoft Teams", meta: "Tidewell" },
  { id: "calendar", name: "Apple Calendar", meta: "Work & Personal" },
];

const EXTRA_SOURCES: ReadonlyArray<{
  readonly id: SourceSetupId;
  readonly name: string;
  readonly meta: string;
}> = [
  { id: "notes", name: "Apple Notes", meta: "Local folders" },
  { id: "reminders", name: "Apple Reminders", meta: "Lists & due dates" },
  { id: "slack", name: "Slack", meta: "Workspaces & channels" },
];

export function OnboardingChoosePanel({ onSelectStep, onSkip }: OnboardingChoosePanelProps) {
  return (
    <SourceSetupShell stepIndex={0}>
      <h1 className="text-[24px] leading-[30px] font-semibold tracking-[-0.025em] text-ink">
        Set up your sources
      </h1>
      <p className="mt-1.5 mb-5 text-[13.5px] leading-5 text-ink-secondary">
        Connect what you use on this Mac. Each source opens its own setup for accounts, starting
        point, and notifications.
      </p>

      <div className="mb-1.5 text-[12px] font-semibold text-ink-muted">Found on this Mac</div>
      <div className="mb-4 overflow-hidden rounded-[11px] border border-hairline-strong bg-surface-subtle">
        {CORE_SOURCES.map((src) => (
          <button
            key={src.id}
            type="button"
            onClick={() => onSelectStep(src.id)}
            className="flex w-full cursor-pointer items-center justify-between border-b border-hairline px-4 py-3 text-left last:border-b-0 hover:bg-accent-soft/45"
          >
            <span className="inline-flex items-baseline gap-2">
              <span className="text-[14px] font-semibold text-ink">{src.name}</span>
              <span className="text-[12px] text-ink-muted">{src.meta}</span>
            </span>
            <span className="text-[12.5px] font-semibold text-accent-deep">Set up →</span>
          </button>
        ))}
      </div>

      <div className="mb-1.5 text-[12px] font-semibold text-ink-muted">Additional sources</div>
      <div className="overflow-hidden rounded-[11px] border border-hairline-strong bg-surface-subtle">
        {EXTRA_SOURCES.map((src) => (
          <button
            key={src.id}
            type="button"
            onClick={() => onSelectStep(src.id)}
            className="flex w-full cursor-pointer items-center justify-between border-b border-hairline px-4 py-3 text-left last:border-b-0 hover:bg-accent-soft/45"
          >
            <span className="inline-flex items-baseline gap-2">
              <span className="text-[14px] font-medium text-ink">{src.name}</span>
              <span className="text-[12px] text-ink-muted">{src.meta}</span>
            </span>
            <span className="text-[12.5px] font-semibold text-accent-deep">Set up →</span>
          </button>
        ))}
      </div>

      <div className="mt-auto flex items-center justify-between pt-5">
        <button
          type="button"
          onClick={onSkip}
          className="cursor-pointer text-[13px] font-medium text-ink-secondary hover:text-ink"
        >
          Skip setup
        </button>
        <button
          type="button"
          onClick={() => onSelectStep("mail")}
          className="airdust-press h-[38px] cursor-pointer rounded-[9px] bg-accent px-5 text-[13.5px] font-semibold text-white hover:bg-accent-deep"
        >
          Start with Apple Mail
        </button>
      </div>
    </SourceSetupShell>
  );
}
