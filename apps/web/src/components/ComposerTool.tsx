import type { LucideIcon } from "lucide-react";
import type { ComponentProps } from "react";

import { IconTooltip } from "./ui/icon-tooltip.tsx";

/**
 * One button in the bar under a message. Pressing it leaves the cursor and what is selected where
 * they are.
 */
export function ComposerTool({
  label,
  shortcut,
  icon: Icon,
  isActive,
  ...button
}: {
  readonly label: string;
  readonly shortcut?: string | undefined;
  readonly icon: LucideIcon;
  /** Whether it is on, or what it opens is open. */
  readonly isActive: boolean;
} & Omit<ComponentProps<"button">, "type" | "className" | "children">) {
  return (
    <IconTooltip label={label} shortcut={shortcut} disabled={isActive}>
      <button
        type="button"
        aria-label={label}
        onMouseDown={(event) => event.preventDefault()}
        {...button}
        className={`airdust-press inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-[8px] hover:bg-ink/6 hover:text-ink ${
          isActive ? "bg-ink/9 text-ink" : "text-ink-secondary"
        }`}
      >
        <Icon size={17} strokeWidth={1.6} aria-hidden="true" />
      </button>
    </IconTooltip>
  );
}
