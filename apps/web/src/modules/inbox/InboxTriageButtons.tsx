import { IconButton } from "../../ui/controls/icon-button.tsx";
import { Icon } from "../../ui/icons/icon.tsx";
import type { InboxItem } from "../../workspace/workspaceTypes.ts";
import { useMarkedItem } from "./inboxMarks.ts";
import { listHeaderPlaces, PLACE_LOOKS, type PlaceAction } from "./placeActions.ts";

interface InboxTriageButtonsProps {
  readonly item: InboxItem;
  readonly onSettle: (id: string) => void;
  /** Left out for an invitation, which is settled instead. */
  readonly onArchive?: ((id: string) => void) | undefined;
  readonly onRestoreToInbox: (id: string) => void;
  readonly onOpenSnooze: () => void;
  readonly onToggleFlag?: ((id: string) => void) | undefined;
}

/** Header buttons that settle, bring back, snooze, or flag a chat or invite. */
export function InboxTriageButtons(props: InboxTriageButtonsProps) {
  const item = useMarkedItem(props.item);
  const handlers: Readonly<Record<PlaceAction, ((id: string) => void) | undefined>> = {
    settle: props.onSettle,
    archive: props.onArchive,
    snooze: props.onOpenSnooze,
    restore: props.onRestoreToInbox,
  };
  return (
    <>
      {listHeaderPlaces(item).map((place) => {
        const handle = handlers[place];
        if (handle === undefined) return null;
        const { label, shortcut, icon } = PLACE_LOOKS[place];
        return (
          <IconButton key={place} label={label} shortcut={shortcut} onClick={() => handle(item.id)}>
            <Icon name={icon} />
          </IconButton>
        );
      })}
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
