import { Button as UiButton } from "@ui-sdk/react/button";
import type { ReactNode } from "react";

type ActionButtonTone = "primary" | "secondary" | "ghost" | "danger";
type ActionButtonSize = "sm" | "md" | "lg";

interface ActionButtonProps {
  readonly tone?: ActionButtonTone;
  readonly size?: ActionButtonSize;
  readonly disabled?: boolean;
  readonly type?: "button" | "submit" | "reset";
  readonly onClick?: (() => void) | undefined;
  readonly className?: string;
  readonly ariaLabel?: string | undefined;
  readonly children: ReactNode;
}

const TONE_CLASSES: Record<ActionButtonTone, string> = {
  primary: "bg-accent text-accent-fg font-semibold enabled:hover:bg-accent-deep",
  secondary:
    "border border-hairline-strong bg-[var(--sheet-canvas)] text-ink font-medium hover:bg-surface-hover",
  ghost: "bg-transparent text-ink-secondary font-medium hover:bg-surface-hover hover:text-ink",
  danger:
    "bg-[var(--danger-bg)] text-white font-semibold enabled:hover:bg-[color-mix(in_oklab,var(--danger-bg)_90%,black)]",
};

const SIZE_CLASSES: Record<ActionButtonSize, string> = {
  sm: "h-[28px] rounded-[7px] px-2.5 text-[12px] gap-1.5",
  md: "h-[34px] rounded-[8px] px-3.5 text-[13px] gap-1.5",
  lg: "h-[38px] rounded-[9px] px-4 text-[13.5px] gap-2",
};

export function ActionButton({
  tone = "primary",
  size = "md",
  disabled = false,
  type = "button",
  onClick,
  className = "",
  ariaLabel,
  children,
}: ActionButtonProps) {
  return (
    <UiButton
      type={type}
      disabled={disabled}
      {...(ariaLabel !== undefined ? { "aria-label": ariaLabel } : {})}
      {...(onClick !== undefined ? { onClick } : {})}
      className={`airdust-press inline-flex shrink-0 cursor-pointer items-center justify-center whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-45 ${TONE_CLASSES[tone]} ${SIZE_CLASSES[size]} ${className}`}
    >
      {children}
    </UiButton>
  );
}
