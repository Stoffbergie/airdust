// @effect-diagnostics globalTimers:off
import { toast } from "@ui-sdk/react/toast";
import { Trash2 } from "lucide-react";
import { useRef, useState } from "react";

import type { AgentDraftDetailView, InboxItem, NavSection } from "../lib/workspaceTypes.ts";
import { AgentDraftBody, type DraftPatch } from "./AgentDraftBody.tsx";
import { ActionButton } from "./ui/action-button.tsx";
import { IconTooltip } from "./ui/icon-tooltip.tsx";
import { SourceBrandIcon } from "./ui/source-brand-icon.tsx";

const SAVE_LIMIT_MS = 5000;

/** Whether a change was saved, or nothing when there is no answer in time. */
function isSavedInTime(saving: Promise<boolean>): Promise<boolean | undefined> {
  const limit = new Promise<undefined>((resolve) => {
    setTimeout(() => resolve(undefined), SAVE_LIMIT_MS);
  });
  return Promise.race([saving, limit]);
}

interface AgentDraftPaneProps {
  readonly item: InboxItem;
  readonly draft: AgentDraftDetailView | undefined;
  readonly onUpdateDraft: (patch: DraftPatch) => Promise<boolean>;
  readonly onDiscard: (id: string) => void;
  readonly onApproveDraft: (id: string, shownText: string) => Promise<boolean>;
  readonly onNavigateCitation: (section: NavSection, inboxId?: string, channelId?: string) => void;
}

/** The text of a draft and its approval, which waits until every change made here is saved. */
function useDraftApproval(
  { id: inboxId, snippet }: InboxItem,
  draft: AgentDraftDetailView | undefined,
  onUpdateDraft: AgentDraftPaneProps["onUpdateDraft"],
  onApproveDraft: AgentDraftPaneProps["onApproveDraft"],
) {
  const [typedText, setTypedText] = useState<string>();
  const shownText = typedText ?? draft?.closingText ?? snippet;
  const [isApproving, setIsApproving] = useState(false);
  const textSave = useRef<Promise<boolean>>(undefined);
  const [otherSaves] = useState(() => new Map<string, Promise<boolean>>());
  const save = (patch: DraftPatch) => {
    const saving = onUpdateDraft(patch);
    if (patch.closingText === undefined) otherSaves.set(JSON.stringify(patch), saving);
    else textSave.current = saving;
  };
  const saveText = async () => {
    if (textSave.current === undefined || (await isSavedInTime(textSave.current))) return true;
    save({ inboxId, closingText: shownText });
    return isSavedInTime(textSave.current);
  };
  const saveOther = async ([change, saving]: readonly [string, Promise<boolean>]) => {
    const isSaved = await isSavedInTime(saving);
    if (isSaved !== undefined) otherSaves.delete(change);
    return isSaved;
  };
  const approve = async () => {
    setIsApproving(true);
    const saves = await Promise.all([saveText(), ...[...otherSaves].map(saveOther)]);
    if (saves.some((isSaved) => isSaved !== true)) {
      toast("Not approved, because a change was not saved. Check the draft and approve it again");
    } else if (await onApproveDraft(inboxId, shownText)) setTypedText(undefined);
    setIsApproving(false);
  };
  return { shownText, setTypedText, isApproving, save, approve };
}

/** Says what keeps a draft from being approved, or nothing when it can go out. */
function findApprovalProblem(
  draft: AgentDraftDetailView | undefined,
  hasUnverifiedClaim: boolean,
): string | undefined {
  if (draft === undefined) return "This draft is no longer waiting for approval";
  if (draft.isAgentRevoked) return "The connection that wrote this was revoked";
  if (hasUnverifiedClaim) return "Remove unverified claim to enable approval";
  const hasRecipient = draft.toRecipients.some(({ email }) => email.trim().length > 0);
  return draft.kind === "chat" || hasRecipient ? undefined : "Add a recipient to approve";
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
  const { shownText, setTypedText, isApproving, save, approve } = useDraftApproval(
    item,
    draft,
    onUpdateDraft,
    onApproveDraft,
  );
  const isWaiting = draft !== undefined;
  const activeClaims = (draft?.claims ?? []).filter((c) => !c.removed);
  const problem = findApprovalProblem(draft, activeClaims.length > 0);
  const hint = isApproving ? "Saving your changes before it is approved" : problem;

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
            isLocked={!isWaiting || draft.isAgentRevoked || isApproving}
            closingText={shownText}
            onTypeClosing={setTypedText}
            activeClaims={activeClaims}
            onUpdateDraft={save}
            onNavigateCitation={onNavigateCitation}
          />
        </div>
      </div>

      <footer className="shrink-0 border-t border-hairline bg-[var(--sheet-canvas)]">
        <div className="mx-auto flex w-full max-w-[740px] items-center justify-between px-10 py-3.5">
          <span className="text-[12.5px] text-ink-muted">
            {hint ?? "Nothing is sent until you approve"}
          </span>
          {isWaiting && (
            <div className="inline-flex items-center gap-2.5">
              <ActionButton tone="secondary" size="md" onClick={() => onDiscard(item.id)}>
                Discard
              </ActionButton>
              {!draft.isAgentRevoked && (
                <ActionButton
                  tone="primary"
                  size="md"
                  disabled={isApproving || problem !== undefined}
                  onClick={() => void approve()}
                >
                  Approve and send
                </ActionButton>
              )}
            </div>
          )}
        </div>
      </footer>
    </main>
  );
}
