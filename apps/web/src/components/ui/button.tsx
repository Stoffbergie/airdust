import type * as React from "react";

const TONES = {
  soft: "bg-send text-fg hover:brightness-110",
  plain: "text-fg-read hover:bg-soft hover:text-fg",
  main: "bg-fg text-ground hover:opacity-90",
} as const;

const SIZES = {
  default: "h-icon-button px-3.5 text-ui",
  small: "h-small-button px-2.5 text-label",
} as const;

/** Worded button: `soft` for the pane's primary action, `plain` for quiet ones, `main` for a dialog's commit. */
export function Button({
  tone = "soft",
  size = "default",
  className = "",
  type = "button",
  ...props
}: React.ComponentProps<"button"> & {
  readonly tone?: keyof typeof TONES;
  readonly size?: keyof typeof SIZES;
}) {
  return (
    <button
      type={type}
      className={`app-no-drag inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-button font-medium transition-[scale,background-color,color,opacity,filter] duration-120 ease-(--ease-out-quick) active:[scale:var(--motion-press-scale)] disabled:pointer-events-none disabled:opacity-45 ${SIZES[size]} ${TONES[tone]} ${className}`}
      {...props}
    />
  );
}
