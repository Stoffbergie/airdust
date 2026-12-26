import { Button as UiButton } from "@ui-sdk/react/button";
import type { ComponentProps } from "react";

type ActionButtonTone = "primary" | "soft" | "secondary" | "ghost" | "danger";
type ActionButtonSize = "sm" | "md" | "lg";

type UiButtonProps = ComponentProps<typeof UiButton>;

interface ActionButtonProps extends Omit<UiButtonProps, "onClick"> {
  readonly tone?: ActionButtonTone;
  readonly size?: ActionButtonSize;
  readonly onClick?: UiButtonProps["onClick"] | undefined;
}

const TONE_CLASSES: Record<ActionButtonTone, string> = {
  primary: "bg-accent text-accent-fg font-semibold enabled:hover:bg-accent-deep",
  soft: "bg-soft text-ink font-semibold hover:bg-soft-strong",
  secondary:
    "border border-hairline-strong bg-[var(--sheet-canvas)] text-ink font-semibold hover:bg-surface-hover",
  ghost: "bg-transparent text-ink-secondary font-semibold hover:bg-soft hover:text-ink",
  danger:
    "bg-[var(--danger-bg)] text-white font-semibold enabled:hover:bg-[color-mix(in_oklab,var(--danger-bg)_90%,black)]",
};

const SIZE_CLASSES: Record<ActionButtonSize, string> = {
  sm: "h-[28px] px-3 text-[12.5px] gap-1.5",
  md: "h-[34px] px-[15px] text-[13.5px] gap-1.5",
  lg: "h-10 px-5 text-[14px] gap-2",
};

/**
 * The buttons with words. One `primary` per screen; `soft` for a way out beside a row, and for a
 * button that opens a `PopMenu` or a `PopPanel`.
 */
export function ActionButton({
  tone = "primary",
  size = "md",
  className = "",
  onClick,
  ...button
}: ActionButtonProps) {
  return (
    <UiButton
      type="button"
      {...button}
      {...(onClick !== undefined && { onClick })}
      className={`airdust-press inline-flex shrink-0 cursor-pointer items-center justify-center rounded-full whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-45 ${TONE_CLASSES[tone]} ${SIZE_CLASSES[size]} ${className}`}
    />
  );
}
