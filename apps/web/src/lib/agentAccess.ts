import type { AccountGroup } from "./accountGroups.ts";
import type { AgentConnection } from "./workspaceTypes.ts";

/** The accounts a connection can read by name, or why it can read none. */
export function describeAccess(
  agent: AgentConnection,
  groups: ReadonlyArray<AccountGroup>,
): string {
  const allowed = new Set(agent.accountIds);
  const names = groups
    .filter(({ accounts }) => accounts.some(({ id, enabled }) => enabled && allowed.has(id)))
    .map(({ name }) => name);
  return agent.revoked || names.length === 0 ? agent.summary : names.join(", ");
}

/** The logo to show for the app that uses a connection. */
export function findClientLogo(client: string): "claude" | "codex" | "other" {
  if (client.startsWith("Claude")) return "claude";
  return client === "Codex" ? "codex" : "other";
}

/** Whether a connection can be given more, which takes a connection that Airdust signed. */
export function canChangeAccess({ revoked, isAltered }: AgentConnection): boolean {
  return !revoked && !isAltered;
}
