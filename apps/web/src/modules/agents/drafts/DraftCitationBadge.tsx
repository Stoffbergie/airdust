import type { DraftCitationView } from "@airdust/contracts";

import { AvatarBadge } from "../../../ui/icons/avatar-badge.tsx";
import { HoverPeekCard } from "../../../ui/popups/hover-peek-card.tsx";
import type { JumpPlace } from "../../../workspace/workspaceTypes.ts";

interface DraftCitationBadgeProps {
  readonly citation: DraftCitationView;
  readonly onJump: (section: JumpPlace, inboxId?: string, channelId?: string) => void;
}

/** Interactive inline `[1]`/`[2]` citation pill displaying Doop `04b` source quote hover card. */
export function DraftCitationBadge({ citation, onJump }: DraftCitationBadgeProps) {
  const triggerJump = () =>
    onJump(citation.targetSection, citation.targetInboxId, citation.channelId);

  return (
    <HoverPeekCard
      trigger={
        <button
          type="button"
          onClick={triggerJump}
          className="mx-0.5 inline-flex h-[17px] min-w-[17px] cursor-pointer items-center justify-center rounded-[4px] bg-surface-selected px-1 align-[1px] text-[10.5px] font-[650] text-ink hover:bg-accent hover:text-accent-fg"
        >
          {citation.index}
        </button>
      }
      content={
        <div className="space-y-2">
          <div className="flex items-center justify-between text-[11px] text-ink-muted">
            <span className="font-medium">{citation.sourceLabel}</span>
            <span className="tabular-nums">{citation.time}</span>
          </div>
          <div className="flex items-center gap-2">
            <AvatarBadge
              initials={citation.authorInitials}
              tint={citation.authorTint}
              avatarUrl={citation.authorAvatar}
              size="sm"
            />
            <div className="min-w-0">
              <div className="truncate text-[12.5px] font-semibold text-ink">
                {citation.authorName}
              </div>
              <div className="truncate text-[11.5px] text-ink-muted">{citation.title}</div>
            </div>
          </div>
          <p className="rounded-[7px] bg-surface-subtle p-2 text-[12px] leading-[1.45] text-ink-secondary">
            “{citation.quote}”
          </p>
          <div className="flex items-center justify-between border-t border-hairline pt-1.5 text-[11px] text-ink-muted">
            <span className="font-mono">{citation.targetHandle}</span>
            <button
              type="button"
              onClick={triggerJump}
              className="cursor-pointer font-semibold text-ink hover:underline"
            >
              Jump to source →
            </button>
          </div>
        </div>
      }
    />
  );
}
