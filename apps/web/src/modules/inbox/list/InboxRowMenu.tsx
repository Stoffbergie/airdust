import { Icon } from "../../../ui/icons/icon.tsx";
import { ContextMenu } from "../../../ui/popups/context-menu.tsx";
import type { MenuEntry } from "../../../ui/popups/menu-entry.tsx";
import type { InboxItem } from "../../../workspace/workspaceTypes.ts";
import { listAgentCopyEntries } from "../../agents/AgentCopyButton.tsx";
import { isSettledChat } from "../../chat/list/chatList.ts";
import { isFolderRow, isSettledInFlagged } from "../inboxItems.ts";
import { useMarkedItem } from "../inboxMarks.ts";
import { listMenuPlaces, PLACE_LOOKS, type PlaceAction } from "../placeActions.ts";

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
  const handlers: Readonly<Record<PlaceAction, ((id: string) => void) | undefined>> = {
    settle: props.onSettle,
    archive: props.onArchive,
    snooze: props.onOpenSnoozeFor,
    restore: props.onRestoreToInbox,
  };
  for (const place of listMenuPlaces(item)) {
    const handle = handlers[place];
    if (handle === undefined) continue;
    const { label, icon } = PLACE_LOOKS[place];
    entries.push({
      type: "item",
      id: place,
      label: place === "snooze" ? `${label}…` : label,
      icon: <Icon name={icon} />,
      onSelect: () => handle(item.id),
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
  const canDelete = !isFromFolder && (!isSettledChat(item) || item.flagged);
  if (canDelete && props.onDelete !== undefined) {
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
