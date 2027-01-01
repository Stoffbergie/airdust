import { IconButton } from "../../ui/controls/icon-button.tsx";
import { Icon } from "../../ui/icons/icon.tsx";
import type { InboxItem } from "../../workspace/workspaceTypes.ts";
import { readPlaceChange } from "./inboxItems.ts";
import { useMarkedItem } from "./inboxMarks.ts";

interface InboxTriageButtonsProps {
  readonly item: InboxItem;
  readonly onSettle: (id: string) => void;
  readonly onRestoreToInbox: (id: string) => void;
  readonly onOpenSnooze: () => void;
  readonly onToggleFlag?: ((id: string) => void) | undefined;
}

/** Header buttons that settle, bring back, snooze, or flag a chat or invite. */
export function InboxTriageButtons(props: InboxTriageButtonsProps) {
  const item = useMarkedItem(props.item);
  const placeChange = readPlaceChange(item);
  return (
    <>
      {placeChange === "restore" && (
        <IconButton label="Move to New" onClick={() => props.onRestoreToInbox(item.id)}>
          <Icon name="move-up" />
        </IconButton>
      )}
      {placeChange === "settle" && (
        <IconButton label="Settle" onClick={() => props.onSettle(item.id)}>
          <Icon name="check" />
        </IconButton>
      )}
      <IconButton label="Snooze" onClick={props.onOpenSnooze}>
        <Icon name="clock" />
      </IconButton>
      {props.onToggleFlag !== undefined && (
        <IconButton
          label={item.flagged ? "Remove flag" : "Flag"}
          onClick={() => props.onToggleFlag?.(item.id)}
        >
          <Icon
            name="flag"
            filled={item.flagged}
            className={item.flagged ? "text-flag" : undefined}
          />
        </IconButton>
      )}
    </>
  );
}
