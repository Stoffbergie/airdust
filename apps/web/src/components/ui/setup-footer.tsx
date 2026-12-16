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
    <div className="mt-auto flex items-center justify-between pt-4">
      <div className="inline-flex items-center gap-3.5">
        <button
          type="button"
          onClick={onBack}
          className="airdust-press h-[38px] cursor-pointer rounded-[9px] border border-hairline-strong bg-[var(--sheet-canvas)] px-3.5 text-[13.5px] font-medium text-ink"
        >
          Back
        </button>
        {onSkip !== undefined && !fromSettings && (
          <button
            type="button"
            onClick={onSkip}
            className="cursor-pointer text-[13px] font-medium text-ink-secondary hover:text-ink"
          >
            Skip for now
          </button>
        )}
      </div>

      {isDisabled ? (
        <span className="inline-flex h-[38px] cursor-not-allowed items-center rounded-[9px] bg-surface-sunk px-4 text-[13.5px] font-semibold text-ink-muted">
          {disabledLabel}
        </span>
      ) : (
        <div className="inline-flex items-center gap-2.5">
          {onSaveReturn !== undefined && !fromSettings && onContinue !== undefined && (
            <button
              type="button"
              onClick={onSaveReturn}
              className="airdust-press h-[38px] cursor-pointer rounded-[9px] border border-hairline-strong bg-[var(--sheet-canvas)] px-3.5 text-[13.5px] font-medium text-ink"
            >
              Save &amp; return
            </button>
          )}
          <button
            type="button"
            onClick={fromSettings || onContinue === undefined ? onSaveReturn : onContinue}
            className="airdust-press h-[38px] cursor-pointer rounded-[9px] bg-accent px-5 text-[13.5px] font-semibold text-white hover:bg-accent-deep"
          >
            {fromSettings || onContinue === undefined ? "Save & return" : continueLabel}
          </button>
        </div>
      )}
    </div>
  );
}
