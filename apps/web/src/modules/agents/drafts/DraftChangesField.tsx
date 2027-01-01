import { type KeyboardEvent, useContext, useState } from "react";

import { ActionButton } from "../../../ui/controls/action-button.tsx";
import type { AgentDraftDetailView } from "../../../workspace/workspaceTypes.ts";
import { WaitingDraftsContext } from "../../writing/drafts/chatDrafts.ts";

const LONGEST_WORDS = 2_000;

/** Is the same function each time, so that React only calls it when the field appears. */
const focusOnce = (field: HTMLTextAreaElement | null) => field?.focus();

/** Where the person writes what the agent of a draft has to change. */
export function DraftChangesField(props: {
  readonly draft: AgentDraftDetailView;
  readonly onClose: () => void;
}) {
  const { draft, onClose } = props;
  const waiting = useContext(WaitingDraftsContext);
  const [words, setWords] = useState(draft.feedback ?? "");
  const [isSending, setIsSending] = useState(false);
  const canSend = !isSending && words.trim() !== "";
  const send = async () => {
    if (!canSend || waiting === undefined) return;
    setIsSending(true);
    const isAsked = await waiting
      .onAskForChanges(draft.inboxId, words)
      .finally(() => setIsSending(false));
    if (isAsked) onClose();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (!isSending) onClose();
    }
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      void send();
    }
  };
  return (
    <div className="mt-1 rounded-[12px] bg-ink/5 p-2.5">
      <textarea
        ref={focusOnce}
        aria-label="What should change"
        placeholder="What should change?"
        value={words}
        readOnly={isSending}
        maxLength={LONGEST_WORDS}
        onChange={(event) => setWords(event.target.value)}
        onKeyDown={onKeyDown}
        className="block field-sizing-content max-h-[160px] min-h-[44px] w-full resize-none bg-transparent px-1 text-[14.5px] leading-[22px] text-ink outline-none placeholder:text-ink-muted"
      />
      <div className="mt-1.5 flex justify-end gap-1.5">
        <ActionButton tone="ghost" size="sm" disabled={isSending} onClick={onClose}>
          Cancel
        </ActionButton>
        <ActionButton tone="soft" size="sm" disabled={!canSend} onClick={() => void send()}>
          Send to {draft.agentClient}
        </ActionButton>
      </div>
    </div>
  );
}
