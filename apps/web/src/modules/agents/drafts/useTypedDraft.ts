import { useMemo, useState } from "react";

import type { WrittenText } from "@airdust/contracts";

import type { AgentDraftDetailView } from "../../../workspace/workspaceTypes.ts";
import { readDraftText, toDraftText } from "../../writing/drafts/draftText.ts";

/** What was typed over a draft, and how often its agent had changed the draft by then. */
interface TypedDraft {
  readonly text: string;
  readonly written: WrittenText | undefined;
  readonly agentEdits: number | undefined;
}

/** The text of a draft as it is, or as it was typed over here since its agent last changed it. */
export function useTypedDraft(draft: AgentDraftDetailView | undefined, snippet: string) {
  const [lastTyped, setLastTyped] = useState<TypedDraft>();
  const agentEdits = draft?.agentEdits;
  const typed = lastTyped?.agentEdits === agentEdits ? lastTyped : undefined;
  const shownText = typed?.text ?? draft?.closingText ?? snippet;
  const activeWritten = typed === undefined ? draft?.closingWritten : typed.written;
  const written = useMemo(
    () => activeWritten ?? readDraftText({ text: shownText }, "plain"),
    [activeWritten, shownText],
  );
  const changeText = (next: WrittenText) => {
    const { text, written: nextWritten } = toDraftText(next);
    setLastTyped({ text, written: nextWritten, agentEdits });
    return { text, written: nextWritten };
  };
  const forgetTyping = () => setLastTyped(undefined);
  return { shownText, activeWritten, written, changeText, forgetTyping };
}
