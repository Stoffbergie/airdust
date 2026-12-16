import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@ui-sdk/react/collapsible";
import { Toolbar, ToolbarButton } from "@ui-sdk/react/toolbar";
import { CheckCircle2, ChevronRight, Clock, Flag } from "lucide-react";

import type { InboxItem } from "../lib/workspaceTypes.ts";
import { LockedComposerBar } from "./LockedComposerBar.tsx";
import { AvatarBadge } from "./ui/avatar-badge.tsx";

interface MailDetailPaneProps {
  readonly item: InboxItem;
  readonly onSettle: (id: string) => void;
  readonly onToggleFlag: (id: string) => void;
  readonly onOpenSnooze: () => void;
}

function DeckAttachmentCard() {
  return (
    <div className="mt-7 inline-block">
      <div className="flex h-[126px] w-[224px] flex-col justify-between rounded-[12px] bg-gradient-to-br from-[#232f67] via-[#34458f] to-[#4f63b8] p-4 text-white shadow-[0_14px_30px_-14px_rgba(24,36,96,0.45)]">
        <div className="flex items-center justify-between text-[10px] tracking-[0.06em] text-white/75 uppercase">
          <span>Tidewell · Q4</span>
          <span>14 slides</span>
        </div>
        <div className="flex items-end justify-between gap-3">
          <div>
            <div className="text-[13.5px] leading-4 font-semibold">
              Board Update &amp; Runway Plan
            </div>
            <div className="mt-1 text-[10.5px] text-white/70">December 2026</div>
          </div>
          <div className="flex items-end gap-1" aria-hidden>
            <span className="h-4 w-2 rounded-xs bg-white/30" />
            <span className="h-6 w-2 rounded-xs bg-white/45" />
            <span className="h-8 w-2 rounded-xs bg-white/65" />
            <span className="h-10 w-2 rounded-xs bg-[#f6dca8]" />
          </div>
        </div>
      </div>
      <div className="mt-2 text-[13px] font-medium text-ink">Q4-board-deck-v4.pdf</div>
      <div className="text-[12px] text-ink-muted">1.8 MB · Slides 6 &amp; 9 updated</div>
    </div>
  );
}

function PriorCollapsedMessage() {
  return (
    <Collapsible className="mt-5 border-y border-hairline">
      <CollapsibleTrigger className="group flex w-full cursor-pointer items-center justify-between py-2.5 text-left text-[13px] text-ink-secondary hover:text-ink">
        <span className="inline-flex min-w-0 items-center gap-2">
          <ChevronRight
            size={14}
            aria-hidden="true"
            className="shrink-0 transition-transform group-data-[open]:rotate-90"
          />
          <AvatarBadge initials="DB" tint="e" size="sm" />
          <span className="font-medium text-ink">You</span>
          <span className="truncate text-ink-muted">
            Can we fold the local-first infra savings into slide 6 before sending?
          </span>
        </span>
        <span className="shrink-0 text-[12px] text-ink-muted tabular-nums">Yesterday 17:04</span>
      </CollapsibleTrigger>
      <CollapsiblePanel className="border-t border-hairline bg-surface-subtle px-4 py-3 text-[13.5px] leading-6 text-ink-secondary">
        Moving sync and FTS5 onto the Mac cut projected Q4 cloud spend by 38%. Worth updating slide
        6 and the runway table before Thursday.
      </CollapsiblePanel>
    </Collapsible>
  );
}

export function MailDetailPane({
  item,
  onSettle,
  onToggleFlag,
  onOpenSnooze,
}: MailDetailPaneProps) {
  const isAnnelie = item.id === "mail-annelie";

  return (
    <main className="airdust-sheet-canvas flex min-w-0 flex-col overflow-hidden rounded-[14px]">
      <header className="flex h-[54px] shrink-0 items-center justify-between border-b border-hairline pr-6 pl-7">
        <span className="text-[12.5px] text-ink-secondary">Inbox · {item.account}</span>
        <Toolbar aria-label="Message actions" className="inline-flex items-center gap-1">
          <ToolbarButton
            onClick={() => onSettle(item.id)}
            title="Settle"
            aria-label="Settle"
            className="airdust-press inline-flex h-[30px] w-[30px] cursor-pointer items-center justify-center rounded-[7px] text-ink-secondary hover:bg-surface-hover hover:text-ink"
          >
            <CheckCircle2 size={16} strokeWidth={2} aria-hidden="true" />
          </ToolbarButton>
          <ToolbarButton
            onClick={onOpenSnooze}
            title="Snooze"
            aria-label="Snooze"
            className="airdust-press inline-flex h-[30px] w-[30px] cursor-pointer items-center justify-center rounded-[7px] text-ink-secondary hover:bg-surface-hover hover:text-ink"
          >
            <Clock size={16} strokeWidth={2} aria-hidden="true" />
          </ToolbarButton>
          <ToolbarButton
            onClick={() => onToggleFlag(item.id)}
            title="Flag"
            aria-label="Flag"
            className="airdust-press inline-flex h-[30px] w-[30px] cursor-pointer items-center justify-center rounded-[7px] text-ink-secondary hover:bg-surface-hover hover:text-ink"
          >
            <Flag
              size={16}
              strokeWidth={2}
              aria-hidden="true"
              className={item.flagged ? "fill-flag text-flag" : ""}
            />
          </ToolbarButton>
        </Toolbar>
      </header>

      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-[740px] px-10 py-8">
          <h2 className="text-[26px] leading-8 font-semibold tracking-[-0.025em] text-ink">
            {item.title}
          </h2>
          {isAnnelie && <PriorCollapsedMessage />}
          <div className="mt-6 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <AvatarBadge initials={item.initials ?? "AK"} tint={item.tint ?? "a"} />
              <div>
                <div className="text-[14px] font-semibold text-ink">{item.sender}</div>
                <div className="text-[12px] text-ink-muted">to you, Sanne, Joris</div>
              </div>
            </div>
            <span className="text-[12px] text-ink-muted tabular-nums">Today, {item.time}</span>
          </div>
          <div className="mt-6 max-w-[64ch] space-y-4 text-[15px] leading-[1.6] text-ink">
            {isAnnelie ? (
              <>
                <p>Morning Dirk,</p>
                <p>
                  Updated slides 6 and 9 with the new runway table and folded in the Q4
                  infrastructure drop after moving everything local-first. Everything reconciles
                  with the October ledger now.
                </p>
                <p>
                  If it looks right on your end, I’ll send the final deck ahead of Thursday’s board
                  call. We also have Q4 runway sign-off at 14:00 today if you want to walk through
                  slide 6 together.
                </p>
              </>
            ) : (
              <p>
                Sharing the latest update for {item.title}. Everything is ready for your review
                whenever you have a quiet minute today.
              </p>
            )}
          </div>
          {isAnnelie && <DeckAttachmentCard />}
        </div>
      </div>

      <LockedComposerBar
        key={item.id}
        placeholder={`Reply to ${item.sender}...`}
        lockedAccount={item.account}
      />
    </main>
  );
}
