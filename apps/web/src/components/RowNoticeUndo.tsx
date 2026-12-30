import type { KeyboardEvent } from "react";

import { type RowNotice, undoRowNotice } from "../lib/rowNotices.ts";
import { ActionButton } from "./ui/action-button.tsx";

/** The list around the row opens what is picked on these keys, so they stay with the button. */
function keepPress(event: KeyboardEvent): void {
  if (event.key === "Enter" || event.key === " ") event.stopPropagation();
}

/** Takes back what a notice in the place of a row says. */
export function RowNoticeUndo(props: {
  readonly notice: RowNotice;
  readonly name: string;
  readonly className?: string;
}) {
  const { notice, name, className = "" } = props;
  return (
    <ActionButton
      tone="soft"
      size="sm"
      data-notice-action
      aria-label={`Undo for ${name}`}
      className={className}
      onKeyDown={keepPress}
      onClick={() => void undoRowNotice(notice)}
    >
      Undo
    </ActionButton>
  );
}
