import type { ReactNode } from "react";

import { IconTooltip } from "./ui/icon-tooltip.tsx";

/** Icon button in the top line of a conversation. */
export function ChatHeaderButton(props: {
  readonly label: string;
  readonly shortcut?: string | undefined;
  /** Given for a button that shows and hides something. */
  readonly isPressed?: boolean | undefined;
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  const tone =
    props.isPressed === true ? "bg-surface-selected text-ink" : "text-[var(--toolbar-icon)]";
  return (
    <IconTooltip label={props.label} shortcut={props.shortcut}>
      <button
        type="button"
        aria-label={props.label}
        aria-pressed={props.isPressed}
        onClick={props.onClick}
        className={`airdust-press inline-flex h-[30px] w-[30px] cursor-pointer items-center justify-center rounded-[7px] hover:bg-surface-selected hover:text-ink ${tone}`}
      >
        {props.children}
      </button>
    </IconTooltip>
  );
}
