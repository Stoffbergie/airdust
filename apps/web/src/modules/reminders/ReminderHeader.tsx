import { Toolbar, ToolbarButton } from "@ui-sdk/react/toolbar";
import type { ReactNode } from "react";

import { HeaderWords } from "../../ui/header-words.tsx";
import { Icon } from "../../ui/icons/icon.tsx";
import { IconTooltip } from "../../ui/popups/icon-tooltip.tsx";
import type { ReminderSummaryView } from "../../workspace/workspaceTypes.ts";
import { AgentCopyButton } from "../agents/AgentCopyButton.tsx";
import { ReminderTick } from "./ReminderTick.tsx";

const HEADER_BUTTON =
  "airdust-press inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-[8px] text-[var(--toolbar-icon)] hover:bg-surface-selected disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent";

function HeaderButton(props: {
  readonly label: string;
  readonly isPressed?: boolean;
  readonly isDisabled?: boolean;
  readonly onClick?: (() => void) | undefined;
  readonly children: ReactNode;
}) {
  return (
    <IconTooltip label={props.label}>
      <ToolbarButton
        aria-label={props.label}
        disabled={props.isDisabled === true}
        {...(props.isPressed === undefined ? {} : { "aria-pressed": props.isPressed })}
        {...(props.onClick === undefined ? {} : { onClick: props.onClick })}
        className={HEADER_BUTTON}
      >
        {props.children}
      </ToolbarButton>
    </IconTooltip>
  );
}

/** The open reminder in the top bar: its tick, its title and what can be done with it. */
export function ReminderHeader(props: {
  readonly reminder: ReminderSummaryView;
  readonly isFlagged: boolean;
  readonly triage?: ReactNode;
  readonly onTick: (isDone: boolean) => void;
  readonly onOpenInReminders?: (() => void) | undefined;
  readonly onFlag: () => void;
  readonly onDelete: () => void;
}) {
  const { isFlagged } = props;
  const { title, completed } = props.reminder;
  return (
    <header className="airdust-drag-region @container flex h-[54px] shrink-0 items-center gap-3 border-b border-hairline pr-[18px] pl-6">
      <ReminderTick label="Done" isDone={completed} onChange={props.onTick} />
      <h2
        title={title}
        className={`min-w-[112px] truncate text-[16px] leading-[22px] font-[650] tracking-[-0.012em] ${
          completed ? "text-ink-muted" : "text-ink"
        }`}
      >
        {title}
      </h2>
      <HeaderWords page={props.reminder.id} />
      <div className="ml-auto flex shrink-0 items-center gap-3">
        {props.triage}
        <Toolbar aria-label="Reminder actions" className="inline-flex shrink-0 items-center gap-2">
          <AgentCopyButton id={props.reminder.id} className={HEADER_BUTTON} />
          <HeaderButton
            label="Open in Reminders"
            isDisabled={props.onOpenInReminders === undefined}
            onClick={props.onOpenInReminders}
          >
            <Icon name="open" />
          </HeaderButton>
          <span aria-hidden="true" className="mx-1 h-[18px] w-px bg-hairline-strong" />
          <HeaderButton label="Flag" isPressed={isFlagged} onClick={props.onFlag}>
            <Icon name="flag" filled={isFlagged} className={isFlagged ? "text-flag" : undefined} />
          </HeaderButton>
          <HeaderButton label="Delete" onClick={props.onDelete}>
            <Icon name="trash" />
          </HeaderButton>
        </Toolbar>
      </div>
    </header>
  );
}
