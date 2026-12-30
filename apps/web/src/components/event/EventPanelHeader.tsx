import { Pencil, Trash2 } from "lucide-react";

import { AgentCopyButton } from "../AgentCopyButton.tsx";
import { CloseButton } from "../ui/close-button.tsx";
import { HeaderWords } from "../ui/header-words.tsx";
import { ICON_BUTTON, IconButton } from "../ui/icon-button.tsx";

/** The bar over the panel. Changing and deleting show where they are allowed. */
export function EventPanelHeader(props: {
  readonly eventId?: string | undefined;
  /** Whether the event that was chosen last is the one shown. */
  readonly isCurrent?: boolean | undefined;
  readonly onEdit?: (() => void) | undefined;
  readonly onDelete?: (() => void) | undefined;
  readonly isSaving?: boolean | undefined;
  readonly isDeleting?: boolean | undefined;
  readonly onClose: () => void;
}) {
  const { onEdit, onDelete } = props.isSaving === true ? {} : props;
  return (
    <header className="airdust-drag-region flex h-[54px] shrink-0 items-center justify-end gap-0.5 px-3.5">
      {props.eventId !== undefined && props.isCurrent === true && (
        <HeaderWords level="window" page={props.eventId} />
      )}
      {onEdit !== undefined && (
        <IconButton label="Edit event" onClick={onEdit}>
          <Pencil size={17} strokeWidth={1.7} aria-hidden="true" />
        </IconButton>
      )}
      {onDelete !== undefined && (
        <IconButton label="Delete event" isPressed={props.isDeleting} onClick={onDelete}>
          <Trash2
            size={17}
            strokeWidth={1.7}
            aria-hidden="true"
            className={props.isDeleting === true ? "text-danger" : ""}
          />
        </IconButton>
      )}
      {props.eventId !== undefined && props.isCurrent === true && (
        <AgentCopyButton
          id={props.eventId}
          className={`${ICON_BUTTON} text-[var(--toolbar-icon)]`}
        />
      )}
      <CloseButton label="Close event details" onClick={props.onClose} />
    </header>
  );
}
