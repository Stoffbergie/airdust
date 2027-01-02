import { Icon } from "../../../ui/icons/icon.tsx";
import type { MenuEntry } from "../../../ui/popups/menu-entry.tsx";
import { PopMenu } from "../../../ui/popups/pop-menu.tsx";
import type { InboxItem } from "../../../workspace/workspaceTypes.ts";
import { canArchiveSettled, isSettledInFlagged, readPlaceChange } from "../../inbox/inboxItems.ts";
import { useMarkedItem } from "../../inbox/inboxMarks.ts";
import { InboxTriageButtons } from "../../inbox/InboxTriageButtons.tsx";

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
  const unreadEntry: MenuEntry = {
    type: "item",
    id: "unread",
    label: unread ? "Mark as read" : "Mark as unread",
    icon: unread ? <Icon name="mail-open" /> : <Icon name="mail" />,
    onSelect: () => void triage.onSetUnread(id, !unread),
  };
  const restoreEntry: MenuEntry = {
    type: "item",
    id: "restore",
    label: "Move to New",
    icon: <Icon name="move-up" />,
    onSelect: () => triage.onRestoreToInbox(id),
  };
  return [
    ...(isSettledInFlagged(item) ? [] : [unreadEntry]),
    ...(canArchiveSettled(item) && readPlaceChange(item) === "restore" ? [restoreEntry] : []),
    { type: "separator", id: "sep-delete" },
    {
      type: "item",
      id: "delete",
      label: "Delete",
      icon: <Icon name="trash" />,
      danger: true,
      onSelect: () => triage.onDelete(id),
    },
  ];
}

/** Settles, snoozes or flags the Inbox row of the open conversation. */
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
        onArchive={triage.onArchive}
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
            <Icon name="more" />
          </button>
        }
      />
    </>
  );
}
