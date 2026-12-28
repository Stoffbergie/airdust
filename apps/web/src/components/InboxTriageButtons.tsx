import { Check, Clock, Flag, Inbox } from "lucide-react";

import { isPutAway } from "../lib/inboxItems.ts";
import { useMarkedItem } from "../lib/inboxMarks.ts";
import type { InboxItem } from "../lib/workspaceTypes.ts";
import { IconButton } from "./ui/icon-button.tsx";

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
  return (
    <>
      {isPutAway(item) ? (
        <IconButton label="Move to Inbox" onClick={() => props.onRestoreToInbox(item.id)}>
          <Inbox size={17} strokeWidth={1.6} />
        </IconButton>
      ) : (
        <IconButton label="Settle" onClick={() => props.onSettle(item.id)}>
          <Check size={17} strokeWidth={1.6} />
        </IconButton>
      )}
      <IconButton label="Snooze" onClick={props.onOpenSnooze}>
        <Clock size={17} strokeWidth={1.6} />
      </IconButton>
      {props.onToggleFlag !== undefined && (
        <IconButton
          label={item.flagged ? "Remove flag" : "Flag"}
          onClick={() => props.onToggleFlag?.(item.id)}
        >
          <Flag
            size={17}
            strokeWidth={1.6}
            className={item.flagged ? "fill-flag text-flag" : undefined}
          />
        </IconButton>
      )}
    </>
  );
}
