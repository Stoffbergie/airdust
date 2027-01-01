import type { AgentIcon } from "@airdust/contracts";
import { isSameIcon } from "@airdust/shared/agents/agentIcon";

import { AgentTile } from "../../ui/icons/agent-tile.tsx";
import { Icon } from "../../ui/icons/icon.tsx";
import { AgentIconPicker } from "./AgentIconPicker.tsx";

function describeOrigin(icon: AgentIcon | undefined, asked: AgentIcon | undefined): string {
  if (icon === undefined) return "It has no icon";
  if (asked === undefined || !isSameIcon(icon, asked)) return "You chose this icon";
  return "path" in icon ? "It drew this icon itself" : "It chose this icon";
}

/** The icon that an agent asks to be known by, which the person can change before agreeing. */
export function RequestIcon(props: {
  readonly name: string;
  readonly icon: AgentIcon | undefined;
  readonly asked: AgentIcon | undefined;
  readonly isDisabled: boolean;
  readonly onChange: (icon: AgentIcon | undefined) => void;
}) {
  const { icon } = props;
  return (
    <div className="flex items-center gap-3.5">
      {icon === undefined ? (
        <span className="-ml-1.5 h-9 w-9 shrink-0 text-ink">
          <Icon name="plug" size="fit" />
        </span>
      ) : (
        <AgentTile icon={icon} size={52} />
      )}
      <div className="text-[13.5px] leading-[19px] text-ink-muted">
        <p>{describeOrigin(icon, props.asked)}</p>
        <AgentIconPicker
          name={props.name}
          icon={icon}
          onChange={props.onChange}
          trigger={
            <button
              type="button"
              disabled={props.isDisabled}
              className="cursor-pointer font-semibold text-ink hover:underline"
            >
              {icon === undefined ? "Choose icon" : "Change icon"}
            </button>
          }
        />
      </div>
    </div>
  );
}
