import type { KeyboardEvent } from "react";

import { type RowNotice, undoRowNotice } from "../lib/rowNotices.ts";
import { ActionButton } from "./ui/action-button.tsx";

/** The list around the row opens what is picked on these keys, so they stay with the button. */
function keepPress(event: KeyboardEvent): void {
  if (event.key === "Enter" || event.key === " ") event.stopPropagation();
}

/** Takes back what a notice in the place of a row says, or tries again what did not work. */
export function RowNoticeUndo(props: { readonly notice: RowNotice; readonly className?: string }) {
  const { notice, className = "" } = props;
  const { name, undo, tryAgain } = notice;
  if (undo === undefined && tryAgain === undefined) return null;
  const label = undo === undefined ? "Try again" : "Undo";
  return (
    <ActionButton
      tone="soft"
      size="sm"
      data-notice-action={tryAgain === undefined ? "" : undefined}
      aria-label={`${label} for ${name}`}
      className={className}
      onKeyDown={keepPress}
      onClick={() => void (tryAgain === undefined ? undoRowNotice(notice) : tryAgain())}
    >
      {label}
    </ActionButton>
  );
}
