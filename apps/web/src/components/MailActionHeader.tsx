import { Toolbar, ToolbarButton } from "@ui-sdk/react/toolbar";
import { Check, Clock, Copy, Flag, FolderInput, Forward, Inbox, Trash2 } from "lucide-react";

import type { InboxItem } from "../lib/workspaceTypes.ts";
import { IconTooltip } from "./ui/icon-tooltip.tsx";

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

/** Top action toolbar for `MailDetailPane` with Settle / Move to Inbox and triage controls. */
export function MailActionHeader(props: MailActionHeaderProps) {
  return (
    <header className="flex h-[54px] shrink-0 items-center justify-between border-b border-hairline px-6">
      <Toolbar aria-label="Message actions" className="inline-flex items-center gap-1">
        <IconTooltip label="Forward">
          <ToolbarButton onClick={props.onForward} aria-label="Forward" className={TOOLBAR_BTN}>
            <Forward size={16} strokeWidth={1.85} aria-hidden="true" />
          </ToolbarButton>
        </IconTooltip>
        {!props.isFolderRow && (
          <>
            <IconTooltip label="Archive">
              <ToolbarButton
                onClick={props.onMoveToFolder}
                aria-label="Archive"
                className={TOOLBAR_BTN}
              >
                <FolderInput size={16} strokeWidth={1.85} aria-hidden="true" />
              </ToolbarButton>
            </IconTooltip>
            <IconTooltip label="Delete">
              <ToolbarButton onClick={props.onDelete} aria-label="Delete" className={TOOLBAR_BTN}>
                <Trash2 size={16} strokeWidth={1.85} aria-hidden="true" />
              </ToolbarButton>
            </IconTooltip>
          </>
        )}
        <span className="mx-1 h-4 w-px bg-hairline" aria-hidden="true" />
        <IconTooltip label="Copy message ref">
          <ToolbarButton
            onClick={props.onCopyRef}
            aria-label="Copy message ref"
            className={TOOLBAR_BTN}
          >
            <Copy size={15.5} strokeWidth={1.85} aria-hidden="true" />
          </ToolbarButton>
        </IconTooltip>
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
            <IconTooltip label="Settle">
              <ToolbarButton onClick={props.onSettle} aria-label="Settle" className={TOOLBAR_BTN}>
                <Check size={16} strokeWidth={2} aria-hidden="true" />
              </ToolbarButton>
            </IconTooltip>
          )}
          <IconTooltip label="Snooze">
            <ToolbarButton onClick={props.onOpenSnooze} aria-label="Snooze" className={TOOLBAR_BTN}>
              <Clock size={16} strokeWidth={1.85} aria-hidden="true" />
            </ToolbarButton>
          </IconTooltip>
          <IconTooltip label="Flag">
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
