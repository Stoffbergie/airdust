import { Icon } from "../../../ui/icons/icon.tsx";
import type { InboxItem } from "../../../workspace/workspaceTypes.ts";
import { useAgentCopyNote } from "../../agents/agentCopy.ts";

/** When a row of the inbox came in, after the mark of a flag or a draft, or that it was copied. */
export function InboxRowTime({ item }: { readonly item: InboxItem }) {
  const copyNote = useAgentCopyNote(item.id);
  return (
    <span className="inline-flex shrink-0 items-center gap-1 text-[11.5px] text-ink-muted tabular-nums">
      {item.flagged && <Icon name="flag" size="tiny" filled className="text-flag" />}
      {(item.kind === "agent" || item.draftId !== undefined) && (
        <Icon name="pen" size="tiny" className="text-ink-muted" />
      )}
      {item.isVoice === true && (
        <Icon name="mic" size="tiny" label="Voice message" className="text-ink-muted" />
      )}
      <span role="status">{copyNote?.label ?? item.time}</span>
    </span>
  );
}
