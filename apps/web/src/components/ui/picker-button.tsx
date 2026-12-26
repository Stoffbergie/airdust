import type { ComponentProps } from "react";

/**
 * A filled button that shows a value and opens a picker for it. Give it to `PopPanel` as its
 * trigger. It turns dark while the picker is open.
 */
export function PickerButton({ className = "", ...props }: ComponentProps<"button">) {
  return (
    <button
      type="button"
      {...props}
      className={`airdust-press inline-flex h-9 max-w-full shrink-0 cursor-pointer items-center gap-2 rounded-[10px] bg-soft px-[13px] text-[14px] font-semibold text-ink tabular-nums hover:bg-soft-strong aria-expanded:bg-accent aria-expanded:text-accent-fg ${className}`}
    />
  );
}
