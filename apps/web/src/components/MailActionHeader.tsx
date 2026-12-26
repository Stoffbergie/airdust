import { Toolbar, ToolbarButton } from "@ui-sdk/react/toolbar";
import {
  Archive,
  Check,
  Clock,
  Copy,
  Flag,
  Forward,
  Inbox,
  MoreVertical,
  Printer,
  Trash2,
} from "lucide-react";
import { useCallback, useState } from "react";

import { isDesktopHost } from "../lib/desktopHost.ts";
import type { InboxItem, MailThreadDetail } from "../lib/workspaceTypes.ts";
import { MailPrintDialog } from "./MailPrintDialog.tsx";
import { IconButton } from "./ui/icon-button.tsx";
import { IconTooltip } from "./ui/icon-tooltip.tsx";
import { PopMenu } from "./ui/pop-menu.tsx";
import { SourceBrandIcon } from "./ui/source-brand-icon.tsx";

const TOOLBAR_BTN =
  "airdust-press inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-[8px] text-[var(--toolbar-icon)] hover:bg-surface-selected hover:text-ink";

interface MailActionHeaderProps {
  readonly item: InboxItem;
  readonly title: string;
  readonly isFolderRow?: boolean | undefined;
  readonly isSettledOrSnoozed?: boolean | undefined;
  readonly onForward: () => void;
  readonly onMoveToFolder: () => void;
  readonly onDelete: () => void;
  /** The conversation once it is read, with the mail that is meant when only one is. */
  readonly detail: MailThreadDetail | undefined;
  readonly messageId: string | undefined;
  readonly onCopyRef: () => void;
  readonly onSettle: () => void;
  readonly onRestoreToInbox?: (() => void) | undefined;
  readonly onToggleFlag: () => void;
  readonly onOpenSnooze: () => void;
}

function MailOverflowMenu(props: {
  readonly onPrint: (() => void) | undefined;
  readonly onCopyRef: () => void;
  readonly onDelete: (() => void) | undefined;
}) {
  const { onPrint, onDelete } = props;
  return (
    <PopMenu
      label="More actions"
      trigger={
        <IconButton label="More actions">
          <MoreVertical size={17} strokeWidth={1.6} aria-hidden="true" />
        </IconButton>
      }
      items={[
        ...(onPrint === undefined
          ? []
          : [
              {
                type: "item",
                id: "print",
                label: "Print…",
                icon: <Printer size={16} strokeWidth={1.7} />,
                onSelect: onPrint,
              } as const,
            ]),
        {
          type: "item",
          id: "copy-ref",
          label: "Copy ref",
          icon: <Copy size={16} strokeWidth={1.7} />,
          onSelect: props.onCopyRef,
        },
        ...(onDelete === undefined
          ? []
          : [
              { type: "separator", id: "sep-delete" } as const,
              {
                type: "item",
                id: "delete",
                label: "Delete",
                icon: <Trash2 size={16} strokeWidth={1.7} />,
                danger: true,
                onSelect: onDelete,
              } as const,
            ]),
      ]}
    />
  );
}

function TriageButtons(props: MailActionHeaderProps) {
  const { flagged } = props.item;
  return (
    <>
      {props.isSettledOrSnoozed && props.onRestoreToInbox !== undefined ? (
        <IconTooltip label="Move to Inbox">
          <ToolbarButton
            onClick={props.onRestoreToInbox}
            aria-label="Move to Inbox"
            className={TOOLBAR_BTN}
          >
            <Inbox size={17} strokeWidth={1.6} aria-hidden="true" />
          </ToolbarButton>
        </IconTooltip>
      ) : (
        <IconTooltip label="Settle" shortcut="E">
          <ToolbarButton onClick={props.onSettle} aria-label="Settle" className={TOOLBAR_BTN}>
            <Check size={17} strokeWidth={1.8} aria-hidden="true" />
          </ToolbarButton>
        </IconTooltip>
      )}
      <IconTooltip label="Snooze" shortcut="H">
        <ToolbarButton onClick={props.onOpenSnooze} aria-label="Snooze" className={TOOLBAR_BTN}>
          <Clock size={17} strokeWidth={1.6} aria-hidden="true" />
        </ToolbarButton>
      </IconTooltip>
      <IconTooltip label={flagged ? "Remove flag" : "Flag"} shortcut="S">
        <ToolbarButton
          onClick={props.onToggleFlag}
          aria-label="Flag"
          aria-pressed={flagged}
          className={TOOLBAR_BTN}
        >
          <Flag
            size={17}
            strokeWidth={1.6}
            aria-hidden="true"
            className={flagged ? "fill-flag text-flag" : ""}
          />
        </ToolbarButton>
      </IconTooltip>
    </>
  );
}

/** What the open conversation is about, and what can be done with it. */
export function MailActionHeader(props: MailActionHeaderProps) {
  const { detail } = props;
  const [printingInboxId, setPrintingInboxId] = useState<string | null>(null);
  if (printingInboxId !== null && printingInboxId !== detail?.inboxId) setPrintingInboxId(null);
  const closePrint = useCallback(() => setPrintingInboxId(null), []);
  const isPrinting = detail !== undefined && printingInboxId === detail.inboxId;
  const canPrint = detail !== undefined && isDesktopHost();
  return (
    <header className="flex h-[54px] shrink-0 items-center gap-2.5 border-b border-hairline pr-[18px] pl-6">
      <SourceBrandIcon kind="mail" size={18} />
      <h2
        title={props.title}
        className="min-w-0 flex-1 truncate text-[16px] leading-[22px] font-[650] tracking-[-0.012em] text-ink"
      >
        {props.title}
      </h2>
      <Toolbar aria-label="Message actions" className="inline-flex shrink-0 items-center gap-1">
        <IconTooltip label="Forward" shortcut="F">
          <ToolbarButton onClick={props.onForward} aria-label="Forward" className={TOOLBAR_BTN}>
            <Forward size={17} strokeWidth={1.6} aria-hidden="true" />
          </ToolbarButton>
        </IconTooltip>
        {!props.isFolderRow && (
          <>
            <IconTooltip label="Archive" shortcut="A">
              <ToolbarButton
                onClick={props.onMoveToFolder}
                aria-label="Archive"
                className={TOOLBAR_BTN}
              >
                <Archive size={17} strokeWidth={1.6} aria-hidden="true" />
              </ToolbarButton>
            </IconTooltip>
            <span className="mx-1 h-[18px] w-px bg-hairline" aria-hidden="true" />
            <TriageButtons {...props} />
          </>
        )}
        <MailOverflowMenu
          onPrint={canPrint ? () => setPrintingInboxId(detail.inboxId) : undefined}
          onCopyRef={props.onCopyRef}
          onDelete={props.isFolderRow ? undefined : props.onDelete}
        />
      </Toolbar>
      {isPrinting && (
        <MailPrintDialog detail={detail} messageId={props.messageId} onClose={closePrint} />
      )}
    </header>
  );
}
