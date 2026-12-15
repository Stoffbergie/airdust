import type * as React from "react";

/** Square icon button matching Maildust's header and toolbar rhythm. */
export function IconButton({
  label,
  size = "default",
  primary = false,
  active = false,
  className = "",
  children,
  ...props
}: Omit<React.ComponentProps<"button">, "aria-label"> & {
  readonly label: string;
  readonly size?: "default" | "header";
  readonly primary?: boolean;
  readonly active?: boolean;
}) {
  const sizeClass = size === "header" ? "size-header-button" : "size-icon-button";
  const colorClass = primary || active ? "text-fg" : "text-icon";
  const activeClass = active ? "bg-chip hover:bg-chip" : "";
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      data-active={active || undefined}
      className={`app-no-drag flex shrink-0 items-center justify-center rounded-button outline-none transition-[scale,background-color,color] duration-120 ease-(--ease-out-quick) hover:bg-soft focus-visible:bg-soft active:[scale:var(--motion-press-icon-scale)] disabled:pointer-events-none disabled:opacity-40 ${sizeClass} ${colorClass} ${activeClass} ${className}`}
      {...props}
    >
      {children}
    </button>
  );
}
