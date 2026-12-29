import type { AgentChange, AgentLevel, AgentRights } from "@airdust/contracts";
import { AGENT_LEVELS, canAnswerFrom, changeAgentRights } from "@airdust/shared/agentRights";

import { type AccountGroup, isSideCalendar, joinSideCalendars } from "./accountGroups.ts";
import type { AccountSummary, AgentConnection } from "./workspaceTypes.ts";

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
