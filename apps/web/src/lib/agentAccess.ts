import type { AgentChange, AgentRights } from "@airdust/contracts";
import { canAnswerFrom, changeAgentRights } from "@airdust/shared/agentRights";

import type { AccountGroup } from "./accountGroups.ts";
import type { AccountSummary, AgentConnection } from "./workspaceTypes.ts";

/** The accounts a connection can read by name, or why it can read none. */
export function describeAccess(
  agent: AgentConnection,
  groups: ReadonlyArray<AccountGroup>,
): string {
  const allowed = new Set(agent.rights.read);
  const names = groups
    .filter(({ accounts }) => accounts.some(({ id, enabled }) => enabled && allowed.has(id)))
    .map(({ name }) => name);
  return agent.revoked || names.length === 0 ? agent.summary : names.join(", ");
}

/** Works out what a connection may do after a change, the way the daemon does. */
export function previewChange(
  rights: AgentRights,
  change: AgentChange,
  accounts: ReadonlyArray<AccountSummary>,
): AgentRights {
  return changeAgentRights(rights, change, (accountId) =>
    accounts.some(
      ({ id, enabled, source }) => id === accountId && enabled && canAnswerFrom(source),
    ),
  );
}

/** The logo to show for the app that uses a connection. */
export function findClientLogo(client: string): "claude" | "codex" | "other" {
  if (client.startsWith("Claude")) return "claude";
  return client.startsWith("Codex") ? "codex" : "other";
}

/** Whether a connection can be given more, which takes a connection that Airdust signed. */
export function canChangeAccess({ revoked, isAltered }: AgentConnection): boolean {
  return !revoked && !isAltered;
}
