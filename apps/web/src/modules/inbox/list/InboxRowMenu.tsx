import { Icon } from "../../../ui/icons/icon.tsx";
import { ContextMenu } from "../../../ui/popups/context-menu.tsx";
import type { MenuEntry } from "../../../ui/popups/menu-entry.tsx";
import type { InboxItem } from "../../../workspace/workspaceTypes.ts";
import { listAgentCopyEntries } from "../../agents/AgentCopyButton.tsx";
import { isSettledChat } from "../../chat/list/chatList.ts";
import { isFolderRow, isSettledInFlagged, readPlaceChange } from "../inboxItems.ts";
import { useMarkedItem } from "../inboxMarks.ts";

interface InboxRowMenuProps {
  readonly item: InboxItem;
  readonly x: number;
  readonly y: number;
  readonly onSettle?: ((id: string) => void) | undefined;
  readonly onRestoreToInbox?: ((id: string) => void) | undefined;
  readonly onArchive?: ((id: string) => void) | undefined;
  readonly onDelete?: ((id: string) => void) | undefined;
  readonly onToggleFlag?: ((id: string) => void) | undefined;
  readonly onSetUnread: (id: string, unread: boolean) => Promise<boolean>;
  readonly onOpenSnoozeFor?: ((id: string) => void) | undefined;
  readonly onClose: () => void;
}

function appendPlaceEntries(
  entries: Array<MenuEntry>,
  item: InboxItem,
  props: InboxRowMenuProps,
): void {
  const placeChange = readPlaceChange(item);
  if (placeChange === "restore" && props.onRestoreToInbox !== undefined) {
    entries.push({
      type: "item",
      id: "restore",
      label: "Move to New",
      icon: <Icon name="move-up" />,
      onSelect: () => props.onRestoreToInbox?.(item.id),
    });
  } else if (placeChange !== undefined && props.onSettle !== undefined) {
    entries.push({
      type: "item",
      id: "settle",
      label: "Settle",
      icon: <Icon name="check" />,
      onSelect: () => props.onSettle?.(item.id),
    });
  }
  if (props.onOpenSnoozeFor !== undefined) {
    entries.push({
      type: "item",
      id: "snooze",
      label: "Snooze…",
      icon: <Icon name="clock" />,
      onSelect: () => props.onOpenSnoozeFor?.(item.id),
    });
  }
}

function appendMarkEntries(
  entries: Array<MenuEntry>,
  item: InboxItem,
  props: InboxRowMenuProps,
): void {
  if (props.onToggleFlag !== undefined) {
    entries.push({
      type: "item",
      id: "flag",
      label: item.flagged ? "Remove flag" : "Flag",
      icon: <Icon name="flag" />,
      onSelect: () => props.onToggleFlag?.(item.id),
    });
  }
  if (item.kind !== "reminder" && !isSettledChat(item) && !isSettledInFlagged(item)) {
    entries.push({
      type: "item",
      id: "unread",
      label: item.unread ? "Mark as read" : "Mark as unread",
      icon: <Icon name={item.unread ? "mail-open" : "mail"} />,
      onSelect: () => void props.onSetUnread(item.id, !item.unread),
    });
  }
  if (props.onArchive !== undefined && !isSettledChat(item)) {
    entries.push({
      type: "item",
      id: "archive",
      label: "Archive",
      icon: <Icon name="archive" />,
      onSelect: () => props.onArchive?.(item.id),
    });
  }
  entries.push({ type: "separator", id: "sep-actions" });
}

/** Right-click context menu for Unified Inbox and folder feed rows. */
export function InboxRowMenu(props: InboxRowMenuProps) {
  const item = useMarkedItem(props.item);
  const isFromFolder = isFolderRow(item);
  const entries: Array<MenuEntry> = [];
  if (!isFromFolder) {
    appendPlaceEntries(entries, item, props);
    appendMarkEntries(entries, item, props);
  }
  entries.push(...listAgentCopyEntries(item.id));
  if (!isFromFolder && !isSettledChat(item) && props.onDelete !== undefined) {
    entries.push({
      type: "item",
      id: "delete",
      label: "Delete",
      icon: <Icon name="trash" />,
      danger: true,
      onSelect: () => props.onDelete?.(item.id),
    });
  }
  return (
    <ContextMenu
      x={props.x}
      y={props.y}
      ariaLabel={`Actions for ${item.title}`}
      items={entries}
      onClose={props.onClose}
    />
  );
}
