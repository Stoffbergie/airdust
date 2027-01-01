import type { ComponentProps } from "react";

import { IconTooltip } from "../popups/icon-tooltip.tsx";

interface IconButtonProps extends Omit<ComponentProps<"button">, "aria-label" | "className"> {
  readonly label: string;
  readonly shortcut?: string | undefined;
  /** Given for a button that shows and hides something. */
  readonly isPressed?: boolean | undefined;
}

export const ICON_BUTTON =
  "airdust-press inline-flex h-[30px] w-[30px] cursor-pointer items-center justify-center rounded-[8px] hover:bg-soft hover:text-ink aria-expanded:bg-soft aria-expanded:text-ink";

/**
 * A round-cornered button with only an icon. Its name shows when the pointer rests on it. It can be
 * the trigger of a `PopMenu` or a `PopPanel`.
 */
export function IconButton({ label, shortcut, isPressed, ...button }: IconButtonProps) {
  const tone = isPressed === true ? "bg-soft-strong text-ink" : "text-[var(--toolbar-icon)]";
  return (
    <IconTooltip label={label} shortcut={shortcut}>
      <button
        type="button"
        aria-pressed={isPressed}
        {...button}
        aria-label={label}
        className={`${ICON_BUTTON} ${tone}`}
      />
    </IconTooltip>
  );
}
