import { Toolbar, ToolbarButton } from "@ui-sdk/react/toolbar";
import { Archive, Check, Clock, Flag, Forward, Inbox } from "lucide-react";

import type { InboxItem, MailThreadDetail } from "../lib/workspaceTypes.ts";
import { AgentCopyButton } from "./AgentCopyButton.tsx";
import { type MailFiling, MailMoreMenu } from "./MailMoreMenu.tsx";
import { HeaderWords } from "./ui/header-words.tsx";
import { IconTooltip } from "./ui/icon-tooltip.tsx";

const TOOLBAR_BTN =
  "airdust-press inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-[8px] text-[var(--toolbar-icon)] hover:bg-surface-selected hover:text-ink";

interface MailActionHeaderProps {
  readonly item: InboxItem;
  readonly subject: string;
  readonly isSettledOrSnoozed?: boolean | undefined;
  readonly onForward: () => void;
  readonly onArchive: () => void;
  /** Left out for a mail that is only listed, which cannot be put anywhere. */
  readonly filing: MailFiling | undefined;
  /** The conversation once it is read, with the mail that is meant when only one is. */
  readonly detail: MailThreadDetail | undefined;
  readonly messageId: string | undefined;
  /** What is copied for an assistant: the shown message, or the conversation. */
  readonly copyId: string;
  readonly onSettle: () => void;
  readonly onRestoreToInbox?: (() => void) | undefined;
  readonly onToggleFlag: () => void;
  readonly onOpenSnooze: () => void;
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

/** The subject of the open conversation and what can be done with it. */
export function MailActionHeader(props: MailActionHeaderProps) {
  return (
    <header className="airdust-drag-region flex h-[54px] shrink-0 items-center gap-2.5 pr-[18px] pl-6">
      <h2
        title={props.subject}
        className="min-w-0 truncate text-[18px] leading-6 font-[650] tracking-[-0.02em] text-ink"
      >
        {props.subject}
      </h2>
      <HeaderWords page={props.item.id} />
      <Toolbar
        aria-label="Message actions"
        className="ml-auto inline-flex shrink-0 items-center gap-1"
      >
        <IconTooltip label="Forward" shortcut="F">
          <ToolbarButton onClick={props.onForward} aria-label="Forward" className={TOOLBAR_BTN}>
            <Forward size={17} strokeWidth={1.6} aria-hidden="true" />
          </ToolbarButton>
        </IconTooltip>
        {props.filing !== undefined && (
          <>
            <IconTooltip label="Archive" shortcut="A">
              <ToolbarButton onClick={props.onArchive} aria-label="Archive" className={TOOLBAR_BTN}>
                <Archive size={17} strokeWidth={1.6} aria-hidden="true" />
              </ToolbarButton>
            </IconTooltip>
            <span className="mx-1 h-[18px] w-px bg-hairline" aria-hidden="true" />
            <TriageButtons {...props} />
          </>
        )}
        <AgentCopyButton id={props.copyId} className={TOOLBAR_BTN} />
        <MailMoreMenu
          buttonClass={TOOLBAR_BTN}
          filing={props.filing}
          detail={props.detail}
          messageId={props.messageId}
          copyId={props.copyId}
        />
      </Toolbar>
    </header>
  );
}
