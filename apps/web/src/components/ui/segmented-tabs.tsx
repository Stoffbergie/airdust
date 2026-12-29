import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from "@ui-sdk/react/segmented-control";
import type { ReactNode } from "react";

interface SegmentedOption<T extends string> {
  readonly value: T;
  readonly label: string;
  readonly icon?: ReactNode;
}

interface SegmentedTabsProps<T extends string> {
  readonly value: T;
  readonly onChange: (value: T) => void;
  readonly options: ReadonlyArray<SegmentedOption<T>>;
  readonly ariaLabel: string;
  readonly size?: "sm" | "md";
}

/** Two to four choices side by side where exactly one holds, like Light or Dark. */
export function SegmentedTabs<T extends string>({
  value,
  onChange,
  options,
  ariaLabel,
  size = "md",
}: SegmentedTabsProps<T>) {
  const sizeClass =
    size === "sm" ? "h-[24px] px-2.5 text-[12.5px]" : "h-[30px] px-[13px] text-[13.5px]";

  return (
    <SegmentedControl
      value={value}
      onValueChange={(next) => {
        if (next !== null) {
          onChange(next);
        }
      }}
      aria-label={ariaLabel}
      className="relative inline-flex max-w-full shrink-0 flex-wrap items-center gap-0.5 rounded-[12px] bg-soft p-[3px]"
    >
      <SegmentedControlIndicator className="airdust-segmented-indicator" />
      {options.map((option) => (
        <SegmentedControlItem
          key={option.value}
          value={option.value}
          className={`relative z-[1] inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-[9px] font-medium whitespace-nowrap text-ink-secondary transition-colors hover:text-ink data-[checked]:font-semibold data-[checked]:text-ink ${sizeClass}`}
        >
          {option.icon}
          {option.label}
        </SegmentedControlItem>
      ))}
    </SegmentedControl>
  );
}
