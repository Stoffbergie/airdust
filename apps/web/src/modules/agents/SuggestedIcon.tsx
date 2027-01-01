import { ActionButton } from "../../ui/controls/action-button.tsx";
import { AgentTile } from "../../ui/icons/agent-tile.tsx";
import type { AgentConnection } from "../../workspace/workspaceTypes.ts";

/** The icon a connected agent would like, to use or not. */
export function SuggestedIcon(props: {
  readonly agent: AgentConnection;
  readonly onSetIcon: (icon: AgentConnection["icon"]) => void;
}) {
  const { icon, suggestedIcon } = props.agent;
  if (suggestedIcon === undefined) return null;
  return (
    <div className="mb-7 flex items-center gap-3 text-[14.5px] leading-5 text-ink">
      <AgentTile icon={suggestedIcon} size={32} />
      <span className="flex-1">
        {"path" in suggestedIcon ? "It drew this icon for itself" : "It would like this icon"}
      </span>
      <ActionButton tone="soft" onClick={() => props.onSetIcon(suggestedIcon)}>
        Use it
      </ActionButton>
      <ActionButton tone="ghost" onClick={() => props.onSetIcon(icon)}>
        No thanks
      </ActionButton>
    </div>
  );
}
