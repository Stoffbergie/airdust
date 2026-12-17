import { toast } from "@ui-sdk/react/toast";
import { Archive, Check, Clock, Copy, Flag, Inbox, Trash2 } from "lucide-react";

import type { InboxItem } from "../lib/workspaceTypes.ts";
import { ContextMenu, type ContextMenuEntry } from "./ui/context-menu.tsx";

interface InboxRowMenuProps {
  readonly item: InboxItem;
  readonly x: number;
  readonly y: number;
  readonly isSettledOrSnoozed?: boolean | undefined;
  readonly onSettle?: ((id: string) => void) | undefined;
  readonly onRestoreToInbox?: ((id: string) => void) | undefined;
  readonly onArchive?: ((id: string) => void) | undefined;
  readonly onDelete?: ((id: string) => void) | undefined;
  readonly onToggleFlag?: ((id: string) => void) | undefined;
  readonly onOpenSnoozeFor?: ((id: string) => void) | undefined;
  readonly onClose: () => void;
}

function appendTriageEntries(entries: Array<ContextMenuEntry>, props: InboxRowMenuProps): void {
  const { item } = props;
  if (props.isSettledOrSnoozed && props.onRestoreToInbox !== undefined) {
    entries.push({
      type: "item",
      id: "restore",
      label: "Move to Inbox",
      icon: <Inbox size={13.5} />,
      onSelect: () => props.onRestoreToInbox?.(item.id),
    });
  } else if (props.onSettle !== undefined) {
    entries.push({
      type: "item",
      id: "settle",
      label: "Settle",
      icon: <Check size={13.5} />,
      onSelect: () => props.onSettle?.(item.id),
    });
  }
  if (props.onOpenSnoozeFor !== undefined) {
    entries.push({
      type: "item",
      id: "snooze",
      label: "Snooze…",
      icon: <Clock size={13.5} />,
      onSelect: () => props.onOpenSnoozeFor?.(item.id),
    });
  }
  if (props.onToggleFlag !== undefined) {
    entries.push({
      type: "item",
      id: "flag",
      label: item.flagged ? "Remove flag" : "Flag",
      icon: <Flag size={13.5} />,
      onSelect: () => props.onToggleFlag?.(item.id),
    });
  }
  if (props.onArchive !== undefined) {
    entries.push({
      type: "item",
      id: "archive",
      label: "Archive",
      icon: <Archive size={13.5} />,
      onSelect: () => props.onArchive?.(item.id),
    });
  }
  entries.push({ type: "separator", id: "sep-actions" });
}

/** Right-click context menu for Unified Inbox and folder feed rows. */
export function InboxRowMenu(props: InboxRowMenuProps) {
  const { item } = props;
  const isFolderRow = item.id.startsWith("folder-row-");
  const entries: Array<ContextMenuEntry> = [];
  if (!isFolderRow) appendTriageEntries(entries, props);
  entries.push({
    type: "item",
    id: "copy-ref",
    label: "Copy message ref",
    icon: <Copy size={13.5} />,
    onSelect: () => {
      const ref = `airdust:${item.kind}/${item.id}`;
      void navigator.clipboard
        .writeText(ref)
        .then(() => toast(`Copied ${ref}`))
        .catch(() => toast(`Handle: ${ref}`));
    },
  });
  if (!isFolderRow && props.onDelete !== undefined) {
    entries.push({
      type: "item",
      id: "delete",
      label: "Delete",
      icon: <Trash2 size={13.5} />,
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
