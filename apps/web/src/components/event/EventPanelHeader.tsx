import { Pencil, Trash2 } from "lucide-react";

import { CloseButton } from "../ui/close-button.tsx";
import { IconButton } from "../ui/icon-button.tsx";

/** The bar over the panel. Changing and deleting show where they are allowed. */
export function EventPanelHeader(props: {
  readonly onEdit?: (() => void) | undefined;
  readonly onDelete?: (() => void) | undefined;
  readonly isSaving?: boolean | undefined;
  readonly isDeleting?: boolean | undefined;
  readonly onClose: () => void;
}) {
  const { onEdit, onDelete } = props.isSaving === true ? {} : props;
  return (
    <header className="airdust-drag-region flex h-[54px] shrink-0 items-center justify-end gap-0.5 px-3.5">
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
      <CloseButton label="Close event details" onClick={props.onClose} />
    </header>
  );
}
