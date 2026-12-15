import type * as React from "react";

const TONES = {
  soft: "bg-send text-fg hover:brightness-110",
  plain: "text-fg-read hover:bg-soft",
  main: "bg-fg text-ground hover:opacity-90",
} as const;

/** Quiet Maildust worded button: `soft` for primary in-pane actions, `plain` for subtle, `main` for modal commit. */
export function Button({
  tone = "soft",
  className = "",
  type = "button",
  ...props
}: React.ComponentProps<"button"> & { readonly tone?: keyof typeof TONES }) {
  return (
    <button
      type={type}
      className={`app-no-drag inline-flex h-icon-button shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-button px-3.5 font-medium text-ui transition-[scale,background-color,opacity,filter] duration-120 ease-(--ease-out-quick) active:[scale:var(--motion-press-scale)] disabled:pointer-events-none disabled:opacity-45 ${TONES[tone]} ${className}`}
      {...props}
    />
  );
}
