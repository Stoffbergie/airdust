import type { RefObject } from "react";

import type { AgentDraftDetailView } from "../../../workspace/workspaceTypes.ts";
import { useReadAfterDwell } from "../../chat/conversation/useReadState.ts";
import type { useChatDraft } from "../../writing/drafts/chatDrafts.ts";
import { AgentDraftBody } from "./AgentDraftBody.tsx";
import { AgentReactionBody } from "./AgentReactionBody.tsx";
import { findApprovalProblem, useDraftApproval } from "./useDraftApproval.ts";

/** Says who wrote a draft, and which message it answers or reacts to. */
function DraftByline({ draft }: { readonly draft: AgentDraftDetailView }) {
  const { agentClient, parentContext } = draft;
  return (
    <p className="truncate px-4 pt-2.5 text-[13px] leading-5 text-ink-muted">
      Drafted by {agentClient}
      {parentContext !== undefined && (
        <>
          {" · to "}
          <span className="font-semibold text-ink-secondary">{parentContext.author}</span>{" "}
          {parentContext.excerpt}
        </>
      )}
    </p>
  );
}

/** What an agent wrote for a chat, where a message for that chat is written. */
export function ChatAgentDraft(props: {
  readonly waiting: NonNullable<ReturnType<typeof useChatDraft>>;
  readonly boxRef: RefObject<HTMLDivElement | null> | undefined;
  readonly allowSend: boolean;
  readonly onEnableSend: () => void;
  readonly onDiscard: (inboxId: string) => void;
}) {
  const { waiting, allowSend, onEnableSend } = props;
  const { draft, onUpdateDraft, onApproveDraft, onNavigateCitation } = waiting;
  const { inboxId, closingText, channelName, subject } = draft;
  useReadAfterDwell(waiting.isChatRead ? inboxId : null, { isOnce: true });
  const approval = useDraftApproval({
    item: { id: inboxId, sender: channelName ?? subject, snippet: closingText },
    draft,
    onUpdateDraft,
    onApproveDraft,
  });
  const { isApproving, failure, forgetFailure, written, save, changeWritten, approve } = approval;
  const activeClaims = draft.claims.filter(({ removed }) => !removed);
  const shared = {
    draft,
    allowSend,
    isApproving,
    failure,
    problem: findApprovalProblem(draft, activeClaims.length > 0),
    byline: <DraftByline draft={draft} />,
    onEnableSend,
    onDiscard: () => {
      forgetFailure();
      props.onDiscard(inboxId);
    },
    onApprove: () => void approve(),
  };
  if (draft.reaction !== undefined)
    return <AgentReactionBody {...shared} reaction={draft.reaction} />;
  return (
    <AgentDraftBody
      {...shared}
      inboxId={inboxId}
      boxRef={props.boxRef}
      isLocked={draft.isAgentRevoked || isApproving}
      written={written}
      signature={undefined}
      withSignature={undefined}
      activeClaims={activeClaims}
      onChangeWritten={changeWritten}
      onChangeSignature={() => undefined}
      onUpdateDraft={save}
      onNavigateCitation={onNavigateCitation}
    />
  );
}
