import type { ComponentProps } from "react";

interface SoftChoiceProps extends Omit<ComponentProps<"button">, "className"> {
  readonly isOn?: boolean | undefined;
  readonly dotColor?: string | undefined;
}

/**
 * A choice that stands in the open and is on or off by itself, with a soft fill when on. Without
 * `isOn` it is a quiet thing to do. When only one of them can hold, use `SoftChoices`. For a button
 * that opens a picker, use `ActionButton` with the tone `soft`.
 */
export function SoftChoice({ isOn, dotColor, children, ...button }: SoftChoiceProps) {
  return (
    <button
      type="button"
      aria-pressed={isOn}
      {...button}
      className={`inline-flex h-9 max-w-full shrink-0 cursor-pointer items-center gap-2 rounded-[10px] px-[13px] text-[14px] transition-colors disabled:cursor-not-allowed ${
        isOn
          ? "bg-soft font-semibold text-ink hover:bg-soft-strong"
          : "font-medium text-ink-muted enabled:hover:text-ink disabled:opacity-50"
      }`}
    >
      {dotColor !== undefined && (
        <span
          aria-hidden="true"
          className="h-[9px] w-[9px] shrink-0 rounded-full"
          style={{ background: dotColor }}
        />
      )}
      <span className="inline-flex min-w-0 items-center gap-2 truncate">{children}</span>
    </button>
  );
}
