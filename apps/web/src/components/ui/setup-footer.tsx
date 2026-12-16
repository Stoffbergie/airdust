import { ActionButton } from "./action-button.tsx";

interface SetupFooterProps {
  readonly onBack: () => void;
  readonly onSkip?: () => void;
  readonly onSaveReturn?: () => void;
  readonly onContinue?: () => void;
  readonly continueLabel?: string;
  readonly disabledLabel?: string;
  readonly isDisabled?: boolean;
  readonly fromSettings?: boolean;
}

export function SetupFooter({
  onBack,
  onSkip,
  onSaveReturn,
  onContinue,
  continueLabel = "Continue",
  disabledLabel = "Allow access to save",
  isDisabled = false,
  fromSettings = false,
}: SetupFooterProps) {
  return (
    <div className="mt-auto flex items-center justify-between pt-5">
      <div className="inline-flex items-center gap-3.5">
        <ActionButton tone="secondary" size="lg" onClick={onBack}>
          Back
        </ActionButton>
        {onSkip !== undefined && !fromSettings && (
          <ActionButton tone="ghost" size="md" onClick={onSkip}>
            Skip for now
          </ActionButton>
        )}
      </div>

      {isDisabled ? (
        <span className="inline-flex h-[38px] cursor-not-allowed items-center rounded-[9px] bg-surface-sunk px-4 text-[13.5px] font-semibold text-ink-muted">
          {disabledLabel}
        </span>
      ) : (
        <div className="inline-flex items-center gap-2.5">
          {onSaveReturn !== undefined && !fromSettings && onContinue !== undefined && (
            <ActionButton tone="secondary" size="lg" onClick={onSaveReturn}>
              Save &amp; return
            </ActionButton>
          )}
          <ActionButton
            tone="primary"
            size="lg"
            onClick={fromSettings || onContinue === undefined ? onSaveReturn : onContinue}
          >
            {fromSettings || onContinue === undefined ? "Save & return" : continueLabel}
          </ActionButton>
        </div>
      )}
    </div>
  );
}
