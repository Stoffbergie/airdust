import { IconButton } from "../../../ui/controls/icon-button.tsx";
import { Icon } from "../../../ui/icons/icon.tsx";

/** The ways out of a new message: throw it away, or close it and keep what is written. */
export function WindowButtons(props: {
  readonly onDiscard: (() => void) | undefined;
  readonly onClose: () => void;
}) {
  return (
    <div className="flex h-[34px] shrink-0 items-center gap-1">
      {props.onDiscard !== undefined && (
        <IconButton label="Discard" onClick={props.onDiscard}>
          <Icon name="trash" />
        </IconButton>
      )}
      <IconButton label="Close" onClick={props.onClose}>
        <Icon name="x" />
      </IconButton>
    </div>
  );
}
