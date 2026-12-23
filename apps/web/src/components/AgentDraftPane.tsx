import { Trash2 } from "lucide-react";
import { useState } from "react";

import type { AgentDraftDetailView, InboxItem, NavSection } from "../lib/workspaceTypes.ts";
import { AgentDraftBody, type DraftPatch } from "./AgentDraftBody.tsx";
import { ActionButton } from "./ui/action-button.tsx";
import { IconTooltip } from "./ui/icon-tooltip.tsx";
import { SourceBrandIcon } from "./ui/source-brand-icon.tsx";

interface AgentDraftPaneProps {
  readonly item: InboxItem;
  readonly draft: AgentDraftDetailView | undefined;
  readonly onUpdateDraft: (patch: DraftPatch) => void;
  readonly onDiscard: (id: string) => void;
  readonly onApproveDraft: (id: string, shownText: string) => Promise<boolean>;
  readonly onNavigateCitation: (section: NavSection, inboxId?: string, channelId?: string) => void;
}

/**
 * Agent Draft Review pane matching Doop `04` / `04b` with a bordered white draft card and a pinned
 * bottom approval bar that stays above the fold at 900px.
 */
export function AgentDraftPane({
  item,
  draft,
  onUpdateDraft,
  onDiscard,
  onApproveDraft,
  onNavigateCitation,
}: AgentDraftPaneProps) {
  const [typedText, setTypedText] = useState<string>();
  const shownText = typedText ?? draft?.closingText ?? item.snippet;
  const approve = async () => {
    if (await onApproveDraft(item.id, shownText)) setTypedText(undefined);
  };
  const activeClaims = (draft?.claims ?? []).filter((c) => !c.removed);
  const isWaiting = draft !== undefined;
  const hasRecipient = draft?.toRecipients.some(({ email }) => email.trim().length > 0);
  const needsRecipient = draft?.kind !== "chat" && hasRecipient === false;
  const canApprove = isWaiting && activeClaims.length === 0 && !needsRecipient;
  let hint = "Nothing is sent until you approve";
  if (!isWaiting) hint = "This draft is no longer waiting for approval";
  if (needsRecipient) hint = "Add a recipient to approve";
  if (activeClaims.length > 0) hint = "Remove unverified claim to enable approval";

  return (
    <main className="airdust-sheet-canvas flex min-w-0 flex-col overflow-hidden">
      <header className="flex h-[54px] shrink-0 items-center justify-between border-b border-hairline px-6">
        <div className="inline-flex min-w-0 items-center gap-2 text-[12.5px] text-ink-secondary">
          <SourceBrandIcon kind="claude" size={14} />
          <span className="truncate">
            Drafted by {draft?.agentClient ?? "Claude Desktop"} ·{" "}
            {draft?.accountAddress ?? item.account}
          </span>
        </div>
        {isWaiting && (
          <IconTooltip label="Discard draft">
            <button
              type="button"
              onClick={() => onDiscard(item.id)}
              aria-label="Discard draft"
              className="airdust-press inline-flex h-[30px] w-[30px] cursor-pointer items-center justify-center rounded-[7px] text-[var(--toolbar-icon)] hover:bg-surface-selected hover:text-danger"
            >
              <Trash2 size={15.5} strokeWidth={1.85} />
            </button>
          </IconTooltip>
        )}
      </header>

      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-[740px] px-10 pt-6 pb-8">
          <AgentDraftBody
            item={item}
            draft={draft}
            closingText={shownText}
            onTypeClosing={setTypedText}
            activeClaims={activeClaims}
            onUpdateDraft={onUpdateDraft}
            onNavigateCitation={onNavigateCitation}
          />
        </div>
      </div>

      <footer className="shrink-0 border-t border-hairline bg-[var(--sheet-canvas)]">
        <div className="mx-auto flex w-full max-w-[740px] items-center justify-between px-10 py-3.5">
          <span className="text-[12.5px] text-ink-muted">{hint}</span>
          {isWaiting && (
            <div className="inline-flex items-center gap-2.5">
              <ActionButton tone="secondary" size="md" onClick={() => onDiscard(item.id)}>
                Discard
              </ActionButton>
              <ActionButton
                tone="primary"
                size="md"
                disabled={!canApprove}
                onClick={() => void approve()}
              >
                Approve and send
              </ActionButton>
            </div>
          )}
        </div>
      </footer>
    </main>
  );
}
