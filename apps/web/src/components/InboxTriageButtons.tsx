import { Check, Clock, Inbox } from "lucide-react";

import { isPutAway } from "../lib/inboxItems.ts";
import type { InboxItem } from "../lib/workspaceTypes.ts";
import { IconTooltip } from "./ui/icon-tooltip.tsx";

interface InboxTriageButtonsProps {
  readonly item: InboxItem;
  readonly onSettle: (id: string) => void;
  readonly onRestoreToInbox: (id: string) => void;
  readonly onOpenSnooze: () => void;
}

const TOOLBAR_BTN =
  "airdust-press inline-flex h-[30px] w-[30px] cursor-pointer items-center justify-center rounded-[7px] text-[var(--toolbar-icon)] hover:bg-surface-selected hover:text-ink";

/** Header buttons that settle, bring back, or snooze a chat or invite. */
export function InboxTriageButtons(props: InboxTriageButtonsProps) {
  const { item } = props;
  const settleLabel = isPutAway(item) ? "Move to Inbox" : "Settle";
  return (
    <div className="inline-flex shrink-0 items-center gap-1">
      <IconTooltip label={settleLabel}>
        <button
          type="button"
          onClick={() => (isPutAway(item) ? props.onRestoreToInbox : props.onSettle)(item.id)}
          aria-label={settleLabel}
          className={TOOLBAR_BTN}
        >
          {isPutAway(item) ? (
            <Inbox size={16} strokeWidth={1.85} />
          ) : (
            <Check size={16} strokeWidth={2} />
          )}
        </button>
      </IconTooltip>
      <IconTooltip label="Snooze">
        <button
          type="button"
          onClick={props.onOpenSnooze}
          aria-label="Snooze"
          className={TOOLBAR_BTN}
        >
          <Clock size={16} strokeWidth={1.85} />
        </button>
      </IconTooltip>
    </div>
  );
}
