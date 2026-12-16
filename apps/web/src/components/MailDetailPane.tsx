import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@ui-sdk/react/collapsible";
import { toast } from "@ui-sdk/react/toast";
import { Toolbar, ToolbarButton } from "@ui-sdk/react/toolbar";
import { Archive, Check, ChevronRight, Clock, Copy, Flag, Reply, Trash2 } from "lucide-react";
import { useRef } from "react";

import type { InboxItem, SentReply } from "../lib/workspaceTypes.ts";
import { LockedComposerBar } from "./LockedComposerBar.tsx";
import { AttachmentChip } from "./ui/attachment-chip.tsx";
import { AvatarBadge } from "./ui/avatar-badge.tsx";
import { IconTooltip } from "./ui/icon-tooltip.tsx";

interface MailDetailPaneProps {
  readonly item: InboxItem;
  readonly replies: ReadonlyArray<SentReply>;
  readonly onSettle: (id: string) => void;
  readonly onArchive: (id: string) => void;
  readonly onDelete: (id: string) => void;
  readonly onToggleFlag: (id: string) => void;
  readonly onOpenSnooze: () => void;
  readonly onSendReply: (body: string, recipients?: string) => void;
}

const TOOLBAR_BTN =
  "airdust-press inline-flex h-[30px] w-[30px] cursor-pointer items-center justify-center rounded-[7px] text-ink-secondary hover:bg-surface-hover hover:text-ink";

function MailActionHeader({
  item,
  onReply,
  onArchive,
  onDelete,
  onCopyRef,
  onSettle,
  onToggleFlag,
  onOpenSnooze,
}: {
  readonly item: InboxItem;
  readonly onReply: () => void;
  readonly onArchive: () => void;
  readonly onDelete: () => void;
  readonly onCopyRef: () => void;
  readonly onSettle: () => void;
  readonly onToggleFlag: () => void;
  readonly onOpenSnooze: () => void;
}) {
  return (
    <header className="flex h-[54px] shrink-0 items-center justify-between border-b border-hairline px-6">
      <Toolbar aria-label="Message actions" className="inline-flex items-center gap-1">
        <IconTooltip label="Reply">
          <ToolbarButton onClick={onReply} aria-label="Reply" className={TOOLBAR_BTN}>
            <Reply size={16} strokeWidth={1.85} aria-hidden="true" />
          </ToolbarButton>
        </IconTooltip>
        <IconTooltip label="Archive">
          <ToolbarButton onClick={onArchive} aria-label="Archive" className={TOOLBAR_BTN}>
            <Archive size={16} strokeWidth={1.85} aria-hidden="true" />
          </ToolbarButton>
        </IconTooltip>
        <IconTooltip label="Delete">
          <ToolbarButton onClick={onDelete} aria-label="Delete" className={TOOLBAR_BTN}>
            <Trash2 size={16} strokeWidth={1.85} aria-hidden="true" />
          </ToolbarButton>
        </IconTooltip>
        <span className="mx-1 h-4 w-px bg-hairline" aria-hidden="true" />
        <IconTooltip label="Copy message ref">
          <ToolbarButton onClick={onCopyRef} aria-label="Copy message ref" className={TOOLBAR_BTN}>
            <Copy size={15.5} strokeWidth={1.85} aria-hidden="true" />
          </ToolbarButton>
        </IconTooltip>
      </Toolbar>

      <Toolbar aria-label="Triage actions" className="inline-flex items-center gap-1">
        <IconTooltip label="Settle">
          <ToolbarButton onClick={onSettle} aria-label="Settle" className={TOOLBAR_BTN}>
            <Check size={16} strokeWidth={2} aria-hidden="true" />
          </ToolbarButton>
        </IconTooltip>
        <IconTooltip label="Snooze">
          <ToolbarButton onClick={onOpenSnooze} aria-label="Snooze" className={TOOLBAR_BTN}>
            <Clock size={16} strokeWidth={1.85} aria-hidden="true" />
          </ToolbarButton>
        </IconTooltip>
        <IconTooltip label="Flag">
          <ToolbarButton onClick={onToggleFlag} aria-label="Flag" className={TOOLBAR_BTN}>
            <Flag
              size={15.5}
              strokeWidth={1.9}
              aria-hidden="true"
              className={item.flagged ? "fill-flag text-flag" : ""}
            />
          </ToolbarButton>
        </IconTooltip>
      </Toolbar>
    </header>
  );
}

function DeckAttachmentCard() {
  return (
    <div className="mt-7 flex flex-col items-start gap-3">
      <div>
        <div
          className="flex h-[126px] w-[224px] flex-col justify-between rounded-[12px] p-4 text-white shadow-[0_14px_30px_-14px_rgba(24,36,96,0.45)]"
          style={{ background: "var(--deck-grad)" }}
        >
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
            <div className="flex items-end gap-1" aria-hidden="true">
              <span className="h-4 w-2 rounded-xs bg-white/30" />
              <span className="h-6 w-2 rounded-xs bg-white/45" />
              <span className="h-8 w-2 rounded-xs bg-white/65" />
              <span
                className="h-10 w-2 rounded-xs"
                style={{ background: "var(--deck-bar-accent)" }}
              />
            </div>
          </div>
        </div>
        <div className="mt-2 text-[13px] font-medium text-ink">Q4-board-deck-v4.pdf</div>
        <div className="text-[12px] text-ink-muted">1.8 MB · PDF · 14 pages</div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <AttachmentChip name="Q4-board-deck-v4.pdf" size="1.8 MB" />
        <AttachmentChip name="runway-reconcile.csv" size="42 KB" />
      </div>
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
            className="shrink-0 transition-transform duration-150 group-data-[open]:rotate-90"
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

function MailRepliesList({ replies }: { readonly replies: ReadonlyArray<SentReply> }) {
  return (
    <>
      {replies.map((reply) => (
        <div key={reply.id} className="mt-6 border-t border-hairline pt-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <AvatarBadge initials="DB" tint="e" size="sm" />
              <span className="text-[13.5px] font-semibold text-ink">{reply.author}</span>
              <span className="text-[12px] text-ink-muted">
                {reply.recipients !== undefined
                  ? `to ${reply.recipients} · via ${reply.account}`
                  : `via ${reply.account}`}
              </span>
            </div>
            <span className="text-[12px] text-ink-muted tabular-nums">{reply.time}</span>
          </div>
          <p className="mt-2.5 text-[14.5px] leading-[1.6] text-ink">{reply.body}</p>
        </div>
      ))}
    </>
  );
}

export function MailDetailPane({
  item,
  replies,
  onSettle,
  onArchive,
  onDelete,
  onToggleFlag,
  onOpenSnooze,
  onSendReply,
}: MailDetailPaneProps) {
  const isAnnelie = item.id === "mail-annelie";
  const composerRef = useRef<HTMLInputElement>(null);

  const handleCopyRef = async () => {
    const ref = `airdust:msg/${item.id}`;
    try {
      if (navigator.clipboard === undefined) {
        throw new Error("Clipboard unavailable");
      }
      await navigator.clipboard.writeText(ref);
      toast(`Copied ${ref}`);
    } catch {
      toast("Unable to access clipboard");
    }
  };

  return (
    <main className="airdust-sheet-canvas flex min-w-0 flex-col overflow-hidden">
      <MailActionHeader
        item={item}
        onReply={() => composerRef.current?.focus()}
        onArchive={() => onArchive(item.id)}
        onDelete={() => onDelete(item.id)}
        onCopyRef={() => void handleCopyRef()}
        onSettle={() => onSettle(item.id)}
        onToggleFlag={() => onToggleFlag(item.id)}
        onOpenSnooze={onOpenSnooze}
      />

      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-[740px] px-10 py-8">
          <h2 className="text-[26px] leading-8 font-semibold tracking-[-0.025em] text-ink">
            {item.title}
          </h2>
          {isAnnelie && <PriorCollapsedMessage />}
          <div className="mt-6 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <AvatarBadge
                initials={item.initials ?? "AK"}
                tint={item.tint ?? "a"}
                avatarUrl={item.avatarUrl}
                size="lg"
              />
              <div>
                <div className="text-[14px] font-semibold text-ink">{item.sender}</div>
                <div className="text-[12px] text-ink-muted">
                  {isAnnelie ? "to you, Sanne, Joris" : `to ${item.account}`}
                </div>
              </div>
            </div>
            <span className="text-[12px] text-ink-muted tabular-nums">
              {item.group}, {item.time}
            </span>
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
          <MailRepliesList replies={replies} />
        </div>
      </div>

      <LockedComposerBar
        key={item.id}
        inputRef={composerRef}
        placeholder="Write a reply..."
        lockedAccount={item.account}
        replyRecipients={
          isAnnelie ? ["Annelie Kruger", "Sanne Hoekstra", "Joris Verhoeven"] : [item.sender]
        }
        onSend={onSendReply}
      />
    </main>
  );
}
