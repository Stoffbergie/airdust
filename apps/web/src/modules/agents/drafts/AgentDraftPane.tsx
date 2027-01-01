import { useState } from "react";

import { HeaderWords } from "../../../ui/header-words.tsx";
import { Icon } from "../../../ui/icons/icon.tsx";
import { SourceBrandIcon } from "../../../ui/icons/source-brand-icon.tsx";
import { IconTooltip } from "../../../ui/popups/icon-tooltip.tsx";
import type {
  AgentDraftDetailView,
  InboxItem,
  JumpPlace,
} from "../../../workspace/workspaceTypes.ts";
import { chooseSignature, useMailSignature } from "../../mail/reply/mailSignature.ts";
import { AgentDraftBody } from "./AgentDraftBody.tsx";
import type { ApproveDraftInput, DraftApproval, DraftPatch } from "./draftActions.ts";
import { DraftConversationEntry } from "./DraftConversationEntry.tsx";
import { DraftEvent } from "./DraftEvent.tsx";
import { findApprovalProblem, useDraftApproval } from "./useDraftApproval.ts";

interface AgentDraftPaneProps {
  readonly item: InboxItem;
  readonly draft: AgentDraftDetailView | undefined;
  readonly allowSend: boolean;
  /** The time that sample data is shown at. */
  readonly fixedNowMs: number | undefined;
  readonly onEnableSend: () => void;
  readonly onUpdateDraft: (patch: DraftPatch) => Promise<boolean>;
  readonly onDiscard: (id: string) => void;
  readonly onApproveDraft: (input: ApproveDraftInput) => Promise<DraftApproval>;
  readonly onNavigateCitation: (section: JumpPlace, inboxId?: string, channelId?: string) => void;
}

function DraftPaneHeader(props: {
  readonly item: InboxItem;
  readonly draft: AgentDraftDetailView | undefined;
  readonly onDiscard: () => void;
}) {
  const { item, draft } = props;
  const title = draft?.subject ?? item.title;
  const agentClient = draft?.agentClient ?? item.agentClient ?? "Claude Desktop";
  return (
    <header className="airdust-drag-region flex h-[54px] shrink-0 items-center gap-2.5 border-b border-hairline pr-[18px] pl-6">
      <SourceBrandIcon kind="claude" size={14} />
      <h2
        title={title}
        className="min-w-0 truncate text-[18px] leading-6 font-[650] tracking-[-0.02em] text-ink"
      >
        {title}
      </h2>
      <span className="shrink-0 text-[13px] text-ink-muted">Drafted by {agentClient}</span>
      <HeaderWords page={item.id} />
      {draft !== undefined && (
        <span className="ml-auto shrink-0">
          <IconTooltip label="Discard draft">
            <button
              type="button"
              onClick={props.onDiscard}
              aria-label="Discard draft"
              className="airdust-press inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-[8px] text-[var(--toolbar-icon)] hover:bg-surface-selected hover:text-danger"
            >
              <Icon name="trash" />
            </button>
          </IconTooltip>
        </span>
      )}
    </header>
  );
}

/**
 * A mail or event that an agent drafted, under the message it answers. One for a chat is in its
 * chat.
 */
export function AgentDraftPane({
  item,
  draft,
  allowSend,
  fixedNowMs,
  onEnableSend,
  onUpdateDraft,
  onDiscard,
  onApproveDraft,
  onNavigateCitation,
}: AgentDraftPaneProps) {
  const approval = useDraftApproval({ item, draft, onUpdateDraft, onApproveDraft });
  const { written, isApproving, failure, save, changeWritten, approve } = approval;
  const [pickedSignature, setPickedSignature] = useState<boolean>();
  const withSignature = pickedSignature ?? draft?.withSignature;
  const signature = useMailSignature(draft?.kind === "mail" ? draft.accountId : undefined);
  const activeClaims = (draft?.claims ?? []).filter((c) => !c.removed);
  const problem = findApprovalProblem(draft, activeClaims.length > 0);
  const changeSignature = (next: boolean) => {
    setPickedSignature(next);
    save({ inboxId: item.id, withSignature: next });
  };

  const discard = () => {
    approval.forgetFailure();
    onDiscard(item.id);
  };

  return (
    <main className="airdust-sheet-canvas flex min-w-0 flex-col overflow-hidden">
      <DraftPaneHeader item={item} draft={draft} onDiscard={discard} />

      <div className="min-h-0 flex-1 overflow-y-auto">
        {draft === undefined ? (
          <p className="px-6 pt-6 text-[14px] text-ink-muted">
            This draft is no longer waiting for approval.
          </p>
        ) : (
          <>
            {draft.event !== undefined && (
              <DraftEvent
                draft={draft}
                event={draft.event}
                fixedNowMs={fixedNowMs}
                isLocked={isApproving}
                onChooseSender={(senderId) => save({ inboxId: item.id, senderId })}
              />
            )}
            <DraftConversationEntry
              inboxId={item.id}
              draft={draft}
              onNavigateCitation={onNavigateCitation}
            />
          </>
        )}
      </div>

      {draft !== undefined && (
        <AgentDraftBody
          inboxId={item.id}
          draft={draft}
          isLocked={draft.isAgentRevoked || isApproving}
          allowSend={allowSend}
          isApproving={isApproving}
          failure={failure}
          problem={problem}
          written={written}
          signature={signature}
          withSignature={withSignature}
          activeClaims={activeClaims}
          onChangeWritten={changeWritten}
          onChangeSignature={changeSignature}
          onUpdateDraft={save}
          onEnableSend={onEnableSend}
          onDiscard={discard}
          onApprove={() =>
            void approve(
              draft.kind === "mail" ? chooseSignature(signature, withSignature) : undefined,
            )
          }
          onNavigateCitation={onNavigateCitation}
        />
      )}
    </main>
  );
}
