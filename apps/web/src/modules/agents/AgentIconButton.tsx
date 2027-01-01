import { AgentMark } from "../../ui/icons/agent-mark.tsx";
import type { AgentConnection } from "../../workspace/workspaceTypes.ts";
import { AgentIconPicker } from "./AgentIconPicker.tsx";

/** The icon of an agent, which opens the choice of another one. */
export function AgentIconButton(props: {
  readonly agent: AgentConnection;
  readonly onSetIcon: (icon: AgentConnection["icon"]) => void;
}) {
  const { agent } = props;
  return (
    <AgentIconPicker
      name={agent.name}
      icon={agent.icon}
      onChange={props.onSetIcon}
      trigger={
        <button
          type="button"
          title="Change icon"
          aria-label={`Change the icon of ${agent.name}`}
          className="-mx-1.5 flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-[9px] hover:bg-soft"
        >
          <AgentMark agent={agent} size={24} />
        </button>
      }
    />
  );
}
