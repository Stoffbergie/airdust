import { useMemo, useState } from "react";

import type { WrittenText } from "@airdust/contracts";

import { readDraftText, toDraftText } from "./draftText.ts";
import type { AgentDraftDetailView } from "./workspaceTypes.ts";

/** The text of a draft as it is, or as it was typed over here. */
export function useTypedDraft(draft: AgentDraftDetailView | undefined, snippet: string) {
  const [typedText, setTypedText] = useState<string>();
  const [typedWritten, setTypedWritten] = useState<WrittenText | null>();
  const shownText = typedText ?? draft?.closingText ?? snippet;
  const activeWritten =
    typedWritten === undefined ? draft?.closingWritten : (typedWritten ?? undefined);
  const written = useMemo(
    () => activeWritten ?? readDraftText({ text: shownText }, "plain"),
    [activeWritten, shownText],
  );
  const changeText = (next: WrittenText) => {
    const typed = toDraftText(next);
    setTypedWritten(typed.written ?? null);
    setTypedText(typed.text);
    return typed;
  };
  const forgetTyping = () => {
    setTypedText(undefined);
    setTypedWritten(undefined);
  };
  return { shownText, activeWritten, written, changeText, forgetTyping };
}
