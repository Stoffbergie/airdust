import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from "@ui-sdk/react/segmented-control";

interface SegmentedOption<T extends string> {
  readonly value: T;
  readonly label: string;
}

interface SegmentedTabsProps<T extends string> {
  readonly value: T;
  readonly onChange: (value: T) => void;
  readonly options: ReadonlyArray<SegmentedOption<T>>;
  readonly ariaLabel: string;
  readonly size?: "sm" | "md";
}

export function SegmentedTabs<T extends string>({
  value,
  onChange,
  options,
  ariaLabel,
  size = "md",
}: SegmentedTabsProps<T>) {
  const itemClass =
    size === "sm"
      ? "relative z-[1] h-[22px] shrink-0 whitespace-nowrap cursor-pointer rounded-[6px] px-2.5 text-[12px] font-medium text-ink-secondary transition-colors data-[checked]:font-semibold data-[checked]:text-ink"
      : "relative z-[1] h-[26px] shrink-0 whitespace-nowrap cursor-pointer rounded-[6px] px-3 text-[12.5px] font-medium text-ink-secondary transition-colors data-[checked]:font-semibold data-[checked]:text-ink";

  return (
    <SegmentedControl
      value={value}
      onValueChange={(next) => {
        if (next !== null) {
          onChange(next);
        }
      }}
      aria-label={ariaLabel}
      className="relative inline-flex shrink-0 items-center gap-0.5 rounded-[8px] bg-[var(--composer-seg-track)] p-0.5"
    >
      <SegmentedControlIndicator className="airdust-segmented-indicator" />
      {options.map((option) => (
        <SegmentedControlItem key={option.value} value={option.value} className={itemClass}>
          {option.label}
        </SegmentedControlItem>
      ))}
    </SegmentedControl>
  );
}
