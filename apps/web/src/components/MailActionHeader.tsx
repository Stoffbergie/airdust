import { Toolbar, ToolbarButton } from "@ui-sdk/react/toolbar";
import {
  Archive,
  Check,
  Clock,
  Copy,
  Flag,
  Forward,
  Inbox,
  MoreHorizontal,
  Trash2,
} from "lucide-react";

import type { InboxItem } from "../lib/workspaceTypes.ts";
import { IconButton } from "./ui/icon-button.tsx";
import { IconTooltip } from "./ui/icon-tooltip.tsx";
import { PopMenu } from "./ui/pop-menu.tsx";

const TOOLBAR_BTN =
  "airdust-press inline-flex h-[30px] w-[30px] cursor-pointer items-center justify-center rounded-[7px] text-[var(--toolbar-icon)] hover:bg-surface-selected hover:text-ink";

interface MailActionHeaderProps {
  readonly item: InboxItem;
  readonly isFolderRow?: boolean | undefined;
  readonly isSettledOrSnoozed?: boolean | undefined;
  readonly onForward: () => void;
  readonly onMoveToFolder: () => void;
  readonly onDelete: () => void;
  readonly onCopyRef: () => void;
  readonly onSettle: () => void;
  readonly onRestoreToInbox?: (() => void) | undefined;
  readonly onToggleFlag: () => void;
  readonly onOpenSnooze: () => void;
}

function MailOverflowMenu(props: {
  readonly onCopyRef: () => void;
  readonly onDelete: () => void;
}) {
  return (
    <PopMenu
      label="More actions"
      align="start"
      trigger={
        <IconButton label="More actions">
          <MoreHorizontal size={16} strokeWidth={1.85} aria-hidden="true" />
        </IconButton>
      }
      items={[
        {
          type: "item",
          id: "copy-ref",
          label: "Copy ref",
          icon: <Copy size={16} strokeWidth={1.7} />,
          onSelect: props.onCopyRef,
        },
        { type: "separator", id: "sep-delete" },
        {
          type: "item",
          id: "delete",
          label: "Delete",
          icon: <Trash2 size={16} strokeWidth={1.7} />,
          danger: true,
          onSelect: props.onDelete,
        },
      ]}
    />
  );
}

/**
 * Top action toolbar for `MailDetailPane` with Settle / Move to Inbox, shortcut hints, and overflow
 * menu.
 */
export function MailActionHeader(props: MailActionHeaderProps) {
  return (
    <header className="flex h-[54px] shrink-0 items-center justify-between border-b border-hairline px-6">
      <Toolbar aria-label="Message actions" className="inline-flex items-center gap-1">
        <IconTooltip label="Forward" shortcut="F">
          <ToolbarButton onClick={props.onForward} aria-label="Forward" className={TOOLBAR_BTN}>
            <Forward size={16} strokeWidth={1.85} aria-hidden="true" />
          </ToolbarButton>
        </IconTooltip>
        {!props.isFolderRow && (
          <IconTooltip label="Archive" shortcut="A">
            <ToolbarButton
              onClick={props.onMoveToFolder}
              aria-label="Archive"
              className={TOOLBAR_BTN}
            >
              <Archive size={16} strokeWidth={1.85} aria-hidden="true" />
            </ToolbarButton>
          </IconTooltip>
        )}
        <span className="mx-1 h-4 w-px bg-hairline" aria-hidden="true" />
        <IconTooltip label="Copy message ref" shortcut="C">
          <ToolbarButton
            onClick={props.onCopyRef}
            aria-label="Copy message ref"
            className={TOOLBAR_BTN}
          >
            <Copy size={15.5} strokeWidth={1.85} aria-hidden="true" />
          </ToolbarButton>
        </IconTooltip>
        {!props.isFolderRow && (
          <MailOverflowMenu onCopyRef={props.onCopyRef} onDelete={props.onDelete} />
        )}
      </Toolbar>

      {!props.isFolderRow && (
        <Toolbar aria-label="Triage actions" className="inline-flex items-center gap-1">
          {props.isSettledOrSnoozed && props.onRestoreToInbox !== undefined ? (
            <ToolbarButton
              onClick={props.onRestoreToInbox}
              className="airdust-press inline-flex h-[30px] cursor-pointer items-center gap-1.5 rounded-[7px] border border-hairline bg-surface-subtle px-2.5 text-[12px] font-medium text-ink hover:bg-surface-selected"
            >
              <Inbox size={14} strokeWidth={1.9} aria-hidden="true" />
              <span>Move to Inbox</span>
            </ToolbarButton>
          ) : (
            <IconTooltip label="Settle" shortcut="E">
              <ToolbarButton onClick={props.onSettle} aria-label="Settle" className={TOOLBAR_BTN}>
                <Check size={16} strokeWidth={2} aria-hidden="true" />
              </ToolbarButton>
            </IconTooltip>
          )}
          <IconTooltip label="Snooze" shortcut="H">
            <ToolbarButton onClick={props.onOpenSnooze} aria-label="Snooze" className={TOOLBAR_BTN}>
              <Clock size={16} strokeWidth={1.85} aria-hidden="true" />
            </ToolbarButton>
          </IconTooltip>
          <IconTooltip label={props.item.flagged ? "Remove flag" : "Flag"} shortcut="S">
            <ToolbarButton onClick={props.onToggleFlag} aria-label="Flag" className={TOOLBAR_BTN}>
              <Flag
                size={15.5}
                strokeWidth={1.9}
                aria-hidden="true"
                className={props.item.flagged ? "fill-flag text-flag" : ""}
              />
            </ToolbarButton>
          </IconTooltip>
        </Toolbar>
      )}
    </header>
  );
}
