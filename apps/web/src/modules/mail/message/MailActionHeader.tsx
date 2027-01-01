import { Toolbar, ToolbarButton } from "@ui-sdk/react/toolbar";

import { HeaderWords } from "../../../ui/header-words.tsx";
import { Icon } from "../../../ui/icons/icon.tsx";
import { IconTooltip } from "../../../ui/popups/icon-tooltip.tsx";
import type { InboxItem, MailThreadDetail } from "../../../workspace/workspaceTypes.ts";
import { AgentCopyButton } from "../../agents/AgentCopyButton.tsx";
import { readPlaceChange } from "../../inbox/inboxItems.ts";
import { type MailFiling, MailMoreMenu } from "./MailMoreMenu.tsx";

const TOOLBAR_BTN =
  "airdust-press inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-[8px] text-[var(--toolbar-icon)] hover:bg-surface-selected hover:text-ink";

interface MailActionHeaderProps {
  readonly item: InboxItem;
  readonly subject: string;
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
  readonly onRestoreToInbox: () => void;
  readonly onToggleFlag: () => void;
  readonly onOpenSnooze: () => void;
}

function TriageButtons(props: MailActionHeaderProps) {
  const { flagged } = props.item;
  const placeChange = readPlaceChange(props.item);
  return (
    <>
      {placeChange === "restore" && (
        <IconTooltip label="Move to New">
          <ToolbarButton
            onClick={props.onRestoreToInbox}
            aria-label="Move to New"
            className={TOOLBAR_BTN}
          >
            <Icon name="move-up" />
          </ToolbarButton>
        </IconTooltip>
      )}
      {placeChange === "settle" && (
        <IconTooltip label="Settle" shortcut="E">
          <ToolbarButton onClick={props.onSettle} aria-label="Settle" className={TOOLBAR_BTN}>
            <Icon name="check" />
          </ToolbarButton>
        </IconTooltip>
      )}
      <IconTooltip label="Snooze" shortcut="H">
        <ToolbarButton onClick={props.onOpenSnooze} aria-label="Snooze" className={TOOLBAR_BTN}>
          <Icon name="clock" />
        </ToolbarButton>
      </IconTooltip>
      <IconTooltip label={flagged ? "Remove flag" : "Flag"} shortcut="S">
        <ToolbarButton
          onClick={props.onToggleFlag}
          aria-label="Flag"
          aria-pressed={flagged}
          className={TOOLBAR_BTN}
        >
          <Icon name="flag" filled={flagged} className={flagged ? "text-flag" : undefined} />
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
            <Icon name="forward" />
          </ToolbarButton>
        </IconTooltip>
        {props.filing !== undefined && (
          <>
            <IconTooltip label="Archive" shortcut="A">
              <ToolbarButton onClick={props.onArchive} aria-label="Archive" className={TOOLBAR_BTN}>
                <Icon name="archive" />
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
