import { Trash2, X } from "lucide-react";

import { IconButton } from "../ui/icon-button.tsx";

/** The ways out of a new message: throw it away, or close it and keep what is written. */
export function WindowButtons(props: {
  readonly onDiscard: (() => void) | undefined;
  readonly onClose: () => void;
}) {
  return (
    <div className="flex h-[34px] shrink-0 items-center gap-1">
      {props.onDiscard !== undefined && (
        <IconButton label="Discard" onClick={props.onDiscard}>
          <Trash2 size={16} strokeWidth={1.7} aria-hidden="true" />
        </IconButton>
      )}
      <IconButton label="Close" onClick={props.onClose}>
        <X size={16} strokeWidth={1.7} aria-hidden="true" />
      </IconButton>
    </div>
  );
}
