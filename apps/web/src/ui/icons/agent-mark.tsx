import { findClientLogo } from "../../modules/agents/agentAccess.ts";
import type { AgentConnection } from "../../workspace/workspaceTypes.ts";
import { AgentTile } from "./agent-tile.tsx";
import { SourceBrandIcon } from "./source-brand-icon.tsx";

/** What a connected agent is known by: its icon or, without one, the logo of its app. */
export function AgentMark(props: {
  readonly agent: Pick<AgentConnection, "icon" | "client">;
  readonly size: number;
}) {
  const { icon, client } = props.agent;
  if (icon !== undefined) return <AgentTile icon={icon} size={props.size} />;
  return <SourceBrandIcon kind={findClientLogo(client)} size={Math.round(props.size * 0.8)} />;
}
