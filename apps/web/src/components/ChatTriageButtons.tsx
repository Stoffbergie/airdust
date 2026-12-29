import { Archive, Mail, MailOpen, MoreVertical, Trash2 } from "lucide-react";

import { useMarkedItem } from "../lib/inboxMarks.ts";
import type { InboxItem } from "../lib/workspaceTypes.ts";
import { InboxTriageButtons } from "./InboxTriageButtons.tsx";
import type { MenuEntry } from "./ui/menu-entry.tsx";
import { PopMenu } from "./ui/pop-menu.tsx";

/** What can be done with a conversation that is in the Inbox. */
export interface ChatTriage {
  readonly onSettle: (id: string) => void;
  readonly onRestoreToInbox: (id: string) => void;
  readonly onOpenSnoozeFor: (id: string) => void;
  readonly onToggleFlag: (id: string) => void;
  readonly onSetUnread: (id: string, unread: boolean) => Promise<boolean>;
  readonly onArchive: (id: string) => void;
  readonly onDelete: (id: string) => void;
}

function listMoreEntries(item: InboxItem, triage: ChatTriage): ReadonlyArray<MenuEntry> {
  const { id, unread } = item;
  return [
    {
      type: "item",
      id: "unread",
      label: unread ? "Mark as read" : "Mark as unread",
      icon: unread ? (
        <MailOpen size={16} strokeWidth={1.7} />
      ) : (
        <Mail size={16} strokeWidth={1.7} />
      ),
      onSelect: () => void triage.onSetUnread(id, !unread),
    },
    {
      type: "item",
      id: "archive",
      label: "Archive",
      icon: <Archive size={16} strokeWidth={1.7} />,
      onSelect: () => triage.onArchive(id),
    },
    { type: "separator", id: "sep-delete" },
    {
      type: "item",
      id: "delete",
      label: "Delete",
      icon: <Trash2 size={16} strokeWidth={1.7} />,
      danger: true,
      onSelect: () => triage.onDelete(id),
    },
  ];
}

/** Settles, snoozes or flags the Inbox row of the open conversation, the same in Inbox and Chats. */
export function ChatTriageButtons(props: {
  readonly item: InboxItem;
  readonly triage: ChatTriage;
}) {
  const { triage } = props;
  const item = useMarkedItem(props.item);
  return (
    <>
      <span aria-hidden="true" className="mx-1 h-5 w-px bg-hairline-strong @max-[380px]:hidden" />
      <InboxTriageButtons
        item={item}
        onSettle={triage.onSettle}
        onRestoreToInbox={triage.onRestoreToInbox}
        onOpenSnooze={() => triage.onOpenSnoozeFor(item.id)}
        onToggleFlag={triage.onToggleFlag}
      />
      <PopMenu
        label="More"
        items={listMoreEntries(item, triage)}
        trigger={
          <button
            type="button"
            aria-label="More"
            className="airdust-press inline-flex h-[30px] w-[30px] cursor-pointer items-center justify-center rounded-[8px] text-[var(--toolbar-icon)] hover:bg-soft hover:text-ink aria-expanded:bg-soft-strong"
          >
            <MoreVertical size={17} strokeWidth={1.6} aria-hidden="true" />
          </button>
        }
      />
    </>
  );
}
