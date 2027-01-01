import { useContext } from "react";

import type { AgentDraftDetailView } from "../../../workspace/workspaceTypes.ts";
import { WaitingDraftsContext } from "../../writing/drafts/chatDrafts.ts";

/** Says which changes the agent of a draft was asked for, until it makes them. */
export function AskedChanges({ draft }: { readonly draft: AgentDraftDetailView }) {
  const waiting = useContext(WaitingDraftsContext);
  if (draft.feedback === undefined || draft.isAgentRevoked) return null;
  return (
    <div className="flex items-start gap-3 bg-[var(--composer-strip)] px-4 py-2 text-[13px] leading-5">
      <p className="max-h-[100px] min-w-0 flex-1 overflow-y-auto break-words whitespace-pre-line text-ink-secondary">
        <span className="font-semibold text-ink">Changes asked</span> {draft.feedback}
      </p>
      <button
        type="button"
        data-notice-action
        onClick={() => void waiting?.onAskForChanges(draft.inboxId, "")}
        className="shrink-0 cursor-pointer text-ink-muted hover:text-ink"
      >
        Take back
      </button>
    </div>
  );
}
