import type * as React from "react";

import { cn } from "../../lib/cn.ts";

/** Square icon button; its label is both the accessible name and the hover tooltip. */
export function IconButton({
  label,
  size = "default",
  active = false,
  className = "",
  children,
  ...props
}: Omit<React.ComponentProps<"button">, "aria-label"> & {
  readonly label: string;
  readonly size?: "default" | "small";
  readonly active?: boolean;
}) {
  const sizeClass = size === "small" ? "size-small-button" : "size-icon-button";
  const stateClass = active ? "bg-chip text-fg hover:bg-chip" : "text-icon hover:bg-soft";
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={cn(
        "flex shrink-0 items-center justify-center rounded-button transition-[scale,background-color,color] duration-120 ease-(--ease-out-quick) app-no-drag hover:text-fg active:[scale:var(--motion-press-icon-scale)] disabled:pointer-events-none disabled:opacity-40",
        sizeClass,
        stateClass,
        className,
      )}
      {...props}
    >
      {children}
    </button>
  );
}
