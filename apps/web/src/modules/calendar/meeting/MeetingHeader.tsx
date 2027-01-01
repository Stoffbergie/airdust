import { useState } from "react";

import { findCallApp } from "@airdust/shared/calendar/calendarLinks";

import { JoinCallButton } from "../../../ui/controls/join-call-button.tsx";
import { HeaderWords } from "../../../ui/header-words.tsx";
import { Icon } from "../../../ui/icons/icon.tsx";
import { SourceBrandIcon } from "../../../ui/icons/source-brand-icon.tsx";
import { ContextMenu } from "../../../ui/popups/context-menu.tsx";
import type { MenuEntry } from "../../../ui/popups/menu-entry.tsx";
import type { InboxItem, RsvpHorizonView } from "../../../workspace/workspaceTypes.ts";
import { formatMonthLabel } from "../../inbox/inboxItems.ts";
import { InboxTriageButtons } from "../../inbox/InboxTriageButtons.tsx";
import { copyLink } from "../../links/copyLink.ts";
import type { MeetingPhase } from "./meetingTimes.ts";

export interface MeetingTriage {
  readonly onSettle: (id: string) => void;
  readonly onRestoreToInbox: (id: string) => void;
  readonly onOpenSnooze: () => void;
  readonly onToggleFlag: (id: string) => void;
}

interface MeetingHeaderProps {
  readonly item: InboxItem;
  readonly horizon: RsvpHorizonView | null;
  readonly phase: MeetingPhase;
  readonly triage: MeetingTriage;
  readonly onOpenCalendar: () => void;
}

const JOIN_LABELS = { ahead: "Join early", soon: "Join", running: "Join now" } as const;

function MeetingMoreMenu(props: {
  readonly joinUrl: string | undefined;
  readonly onOpenCalendar: () => void;
}) {
  const { joinUrl } = props;
  const [corner, setCorner] = useState<{ readonly x: number; readonly y: number } | null>(null);
  const entries: Array<MenuEntry> = [
    { type: "item", id: "calendar", label: "Show in Calendar", onSelect: props.onOpenCalendar },
  ];
  if (joinUrl !== undefined) {
    entries.push({
      type: "item",
      id: "copy-link",
      label: "Copy call link",
      onSelect: () => void copyLink(joinUrl),
    });
  }
  return (
    <>
      <button
        type="button"
        aria-label="More"
        aria-haspopup="menu"
        aria-expanded={corner !== null}
        onClick={(event) => {
          const button = event.currentTarget.getBoundingClientRect();
          const below = { x: button.right - 208, y: button.bottom + 6 };
          setCorner((shown) => (shown === null ? below : null));
        }}
        className="airdust-press inline-flex h-[30px] w-[30px] cursor-pointer items-center justify-center rounded-[7px] text-[var(--toolbar-icon)] hover:bg-surface-selected hover:text-ink"
      >
        <Icon name="more" />
      </button>
      {corner !== null && (
        <ContextMenu {...corner} ariaLabel="More" items={entries} onClose={() => setCorner(null)} />
      )}
    </>
  );
}

/** Names the meeting and holds Join and what can be done with its inbox row. */
export function MeetingHeader({
  item,
  horizon,
  phase,
  triage,
  onOpenCalendar,
}: MeetingHeaderProps) {
  const { eventId = "", joinUrl } = horizon ?? {};
  const title = horizon?.title ?? item.sender;
  const call = joinUrl === undefined ? undefined : { eventId, title, joinUrl };
  return (
    <header className="airdust-drag-region flex h-[54px] shrink-0 items-center gap-2 border-b border-hairline px-6">
      <SourceBrandIcon
        kind={findCallApp(joinUrl) ?? "calendar"}
        size={16}
        dayNum={item.calendarDayNum?.toString()}
        monthLabel={formatMonthLabel(item.eventStartAt)}
      />
      <span className="min-w-0 truncate text-[15px] font-[650] text-ink" title={title}>
        {title}
      </span>
      <HeaderWords page={item.id} />
      <div className="ml-auto flex shrink-0 items-center gap-2">
        {call !== undefined && phase !== "over" && (
          <>
            <JoinCallButton call={call} label={JOIN_LABELS[phase]} isDue={phase !== "ahead"} />
            <span aria-hidden="true" className="mx-1.5 h-5 w-px shrink-0 bg-hairline-strong" />
          </>
        )}
        <div className="flex shrink-0 items-center gap-1">
          <InboxTriageButtons item={item} {...triage} />
          {horizon !== null && (
            <MeetingMoreMenu joinUrl={joinUrl} onOpenCalendar={onOpenCalendar} />
          )}
        </div>
      </div>
    </header>
  );
}
