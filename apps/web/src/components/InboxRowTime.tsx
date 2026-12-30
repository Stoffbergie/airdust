import { Flag, Mic, Pencil } from "lucide-react";

import { useAgentCopyNote } from "../lib/agentCopy.ts";
import type { InboxItem } from "../lib/workspaceTypes.ts";

/** When a row of the inbox came in, after the mark of a flag or a draft, or that it was copied. */
export function InboxRowTime({ item }: { readonly item: InboxItem }) {
  const copyNote = useAgentCopyNote(item.id);
  return (
    <span className="inline-flex shrink-0 items-center gap-1 text-[11.5px] text-ink-muted tabular-nums">
      {item.flagged && (
        <Flag size={10} strokeWidth={2.2} aria-hidden="true" className="fill-flag text-flag" />
      )}
      {(item.kind === "agent" || item.draftId !== undefined) && (
        <Pencil size={10} strokeWidth={2} aria-hidden="true" className="text-ink-muted" />
      )}
      {item.isVoice === true && (
        <Mic size={10} strokeWidth={2} aria-label="Voice message" className="text-ink-muted" />
      )}
      <span role="status">{copyNote?.label ?? item.time}</span>
    </span>
  );
}
