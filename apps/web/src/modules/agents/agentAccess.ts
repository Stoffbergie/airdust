import type { AgentChange, AgentLevel, AgentRights } from "@airdust/contracts";
import { AGENT_LEVELS, canWriteIn, changeAgentRights } from "@airdust/shared/agents/agentRights";

import { formatPastTime } from "../../ui/behaviour/pastTime.ts";
import type { AccountSummary, AgentConnection } from "../../workspace/workspaceTypes.ts";
import { type AccountGroup, isSideCalendar, joinSideCalendars } from "../accounts/accountGroups.ts";

const LEVEL_WORDS: Record<AgentLevel, string> = {
  read: "Reads",
  draft: "Drafts in",
  write: "Sends from",
};

/** Says in a few words the most that a connection may do and where, or why it may do nothing. */
export function describeAccess(
  agent: AgentConnection,
  groups: ReadonlyArray<AccountGroup>,
): string {
  const joined = joinSideCalendars(groups);
  const nameAllowed = (right: AgentLevel) => {
    const allowed = new Set(agent.rights[right]);
    return joined.flatMap(({ name, accounts }) => {
      const open = accounts.filter(({ id, enabled }) => enabled && allowed.has(id));
      const [first, ...others] = open;
      if (first === undefined) return [];
      return [others.length === 0 && isSideCalendar(first) ? first.displayName : name];
    });
  };
  const level = AGENT_LEVELS.findLast((right) => nameAllowed(right).length > 0) ?? "read";
  const [first, ...others] = nameAllowed(level);
  if (agent.revoked || agent.isAltered || first === undefined) return agent.summary;
  const more = others.length === 0 ? "" : ` and ${String(others.length)} more`;
  return `${LEVEL_WORDS[level]} ${first}${more}`;
}

/** Works out what a connection may do after a change, the way the daemon does. */
export function previewChange(
  rights: AgentRights,
  change: AgentChange,
  accounts: ReadonlyArray<AccountSummary>,
): AgentRights {
  return changeAgentRights(rights, change, (accountId) =>
    accounts.some((account) => account.id === accountId && account.enabled && canWriteIn(account)),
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

/** Says when an agent was last used, or why it is not. */
export function describeLastUse({ revoked, lastActive }: AgentConnection): string {
  if (revoked) return "Access revoked";
  if (lastActive === undefined) return "Not used yet";
  return `Last used ${formatPastTime(lastActive).replace("Yesterday", "yesterday")}`;
}
