import { useContext } from "react";

import type { AgentDraftDetailView } from "../../../workspace/workspaceTypes.ts";
import { WaitingDraftsContext } from "../../writing/drafts/chatDrafts.ts";

/** Says that nobody heard the changes, a moment later, as an agent that waits hears them at once. */
function NotHeard({ agentClient }: { readonly agentClient: string }) {
  return (
    <p className="max-h-10 overflow-hidden text-ink-muted transition-[max-height,opacity] delay-2000 duration-200 starting:max-h-0 starting:opacity-0">
      {agentClient} isn’t waiting. The chat that wrote this gets it when it uses Airdust again.
    </p>
  );
}

/** Says which changes the agent of a draft was asked for, and whether it heard and made them. */
export function AskedChanges({ draft }: { readonly draft: AgentDraftDetailView }) {
  const waiting = useContext(WaitingDraftsContext);
  const { feedback, doneFeedback } = draft;
  const words = feedback ?? doneFeedback;
  if (words === undefined || draft.isAgentRevoked) return null;
  const isAsked = feedback !== undefined;
  return (
    <div className="flex items-start gap-3 bg-[var(--composer-strip)] px-4 py-2 text-[13px] leading-5">
      <div className="min-w-0 flex-1">
        <p className="max-h-[100px] overflow-y-auto break-words whitespace-pre-line text-ink-secondary">
          <span className="font-semibold text-ink">
            {isAsked ? "Changes asked" : "Changed as you asked"}
          </span>{" "}
          {words}
        </p>
        {isAsked && draft.isFeedbackHeard !== true && <NotHeard agentClient={draft.agentClient} />}
      </div>
      {isAsked && (
        <button
          type="button"
          data-notice-action
          onClick={() => void waiting?.onAskForChanges(draft.inboxId, "")}
          className="shrink-0 cursor-pointer text-ink-muted hover:text-ink"
        >
          Take back
        </button>
      )}
    </div>
  );
}
