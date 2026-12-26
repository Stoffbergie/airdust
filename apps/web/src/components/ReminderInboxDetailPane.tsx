import { isPutAway } from "../lib/inboxItems.ts";
import type { InboxItem, NavSection } from "../lib/workspaceTypes.ts";
import { ActionButton } from "./ui/action-button.tsx";

/** A reminder that was picked in the inbox, with what can be done about it. */
export function ReminderInboxDetailPane(props: {
  readonly item: InboxItem;
  readonly onSettle: (id: string) => void;
  readonly onRestoreToInbox: (id: string) => void;
  readonly onOpenSnooze: () => void;
  readonly onNavigateCitation: (section: NavSection, inboxId?: string) => void;
}) {
  const { sender, group, time, triageState } = props.item;
  const when = triageState === "snoozed" ? `Snoozed until ${group}, ${time}` : time;
  return (
    <main className="airdust-sheet-canvas flex min-w-0 flex-col overflow-y-auto px-10 py-8">
      <div className="text-[12px] font-medium text-ink-muted">
        Apple Reminders · {sender} · {when}
      </div>
      <h2 className="mt-2 text-[24px] leading-8 font-[650] tracking-[-0.025em] text-ink">
        {props.item.title}
      </h2>
      {props.item.snippet.length > 0 && (
        <div className="mt-3 text-[13.5px] text-ink-secondary">{props.item.snippet}</div>
      )}
      <div className="mt-6 flex flex-wrap items-center gap-2">
        <ActionButton
          tone="primary"
          size="md"
          onClick={() =>
            (isPutAway(props.item) ? props.onRestoreToInbox : props.onSettle)(props.item.id)
          }
        >
          {isPutAway(props.item) ? "Move to Inbox" : "Settle"}
        </ActionButton>
        <ActionButton tone="secondary" size="md" onClick={props.onOpenSnooze}>
          Snooze
        </ActionButton>
        <ActionButton
          tone="ghost"
          size="md"
          onClick={() => props.onNavigateCitation("reminders", props.item.id.replace(/^rem-/, ""))}
        >
          Open Reminders
        </ActionButton>
      </div>
    </main>
  );
}
