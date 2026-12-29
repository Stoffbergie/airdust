import type { AccessRequestView, AgentLevel, AgentRights } from "@airdust/contracts";
import { NO_RIGHTS, withoutLooseRights } from "@airdust/shared/agentRights";

import type { AccountGroup } from "./accountGroups.ts";
import { filterGroups, writeReceivers } from "./agentLevels.ts";
import type { AgentConnection } from "./workspaceTypes.ts";

/** What waits for a yes or no, with the connection that asks for more when it is one. */
export interface WaitingRequest {
  readonly request: AccessRequestView;
  readonly agent: AgentConnection | undefined;
  readonly before: AgentRights;
}

/** One right that a request adds, with the accounts it adds it for. */
export interface RequestedRight {
  readonly right: AgentLevel;
  readonly title: string;
  readonly detail: string | undefined;
  readonly groups: ReadonlyArray<AccountGroup>;
}

const RIGHT_TITLES: Record<AgentLevel, string> = {
  read: "Read",
  draft: "Write drafts",
  write: "Send answers by itself",
};

/** The most that can go wrong stands first. */
const SHOWN_ORDER: ReadonlyArray<AgentLevel> = ["write", "read", "draft"];

const MAX_NAMED_ACCOUNTS = 2;

/** Puts each request beside the connection that made it. */
export function listWaitingRequests(
  requests: ReadonlyArray<AccessRequestView>,
  agents: ReadonlyArray<AgentConnection>,
): ReadonlyArray<WaitingRequest> {
  return requests.map((request) => {
    const agent = agents.find(({ id }) => id === request.agentId);
    return { request, agent, before: agent?.rights ?? NO_RIGHTS };
  });
}

function keepOnly(ids: ReadonlyArray<string>, allowed: ReadonlyArray<string>) {
  const allowedIds = new Set(allowed);
  return ids.filter((id) => allowedIds.has(id));
}

/** Keeps of what was chosen only what the request still shows, which can change while it is open. */
export function keepShown(chosen: AgentRights, { wanted }: AccessRequestView): AgentRights {
  return withoutLooseRights({
    read: keepOnly(chosen.read, wanted.read),
    draft: keepOnly(chosen.draft, wanted.draft),
    write: keepOnly(chosen.write, wanted.write),
    sendPolicy: wanted.sendPolicy,
  });
}

function keepAdded(
  { request, before }: WaitingRequest,
  groups: ReadonlyArray<AccountGroup>,
  right: AgentLevel,
): ReadonlyArray<AccountGroup> {
  return filterGroups(
    groups,
    ({ id }) => request.wanted[right].includes(id) && !before[right].includes(id),
  );
}

function describeRight(
  right: AgentLevel,
  chosen: AgentRights,
  before: AgentRights,
): string | undefined {
  if (right === "read") return undefined;
  if (right === "draft") return "They wait in Airdust until you send them.";
  const hadIds = new Set(before.write);
  const write = chosen.write.filter((id) => !hadIds.has(id));
  if (write.length === 0) return "Off for every account.";
  return `${writeReceivers({ ...chosen, write })} You get a minute to stop each one.`;
}

/**
 * Lists what a request adds and can still be switched on or off. A right goes when the one it needs
 * is off, and drafts are left out where answers are sent.
 */
export function listRequestedRights(
  waiting: WaitingRequest,
  groups: ReadonlyArray<AccountGroup>,
  chosen: AgentRights,
): ReadonlyArray<RequestedRight> {
  const isOffered: Record<AgentLevel, (id: string) => boolean> = {
    read: () => true,
    draft: (id) => chosen.read.includes(id) && !chosen.write.includes(id),
    write: (id) => chosen.draft.includes(id),
  };
  return SHOWN_ORDER.map((right) => ({
    right,
    title: RIGHT_TITLES[right],
    detail: describeRight(right, chosen, waiting.before),
    groups: filterGroups(keepAdded(waiting, groups, right), ({ id }) => isOffered[right](id)),
  })).filter((requested) => requested.groups.length > 0);
}

function nameReading(waiting: WaitingRequest, groups: ReadonlyArray<AccountGroup>): string {
  const names = keepAdded(waiting, groups, "read").map(({ name }) => name);
  const isShort = waiting.agent !== undefined && names.length <= MAX_NAMED_ACCOUNTS;
  if (isShort) return `read ${names.join(" and ")}`;
  return waiting.agent === undefined ? "read your accounts" : "read more accounts";
}

/** Puts everything a request adds in one question. */
export function askQuestion(waiting: WaitingRequest, groups: ReadonlyArray<AccountGroup>): string {
  const adds = (right: AgentLevel) => keepAdded(waiting, groups, right).length > 0;
  const abilities = [
    ...(adds("write") ? ["send answers by itself"] : []),
    ...(adds("read") ? [nameReading(waiting, groups)] : []),
    ...(adds("draft") && !adds("write") ? ["write drafts"] : []),
  ];
  const { name } = waiting.request;
  if (abilities.length === 0) return `${name} asks for access`;
  return `Let ${name} ${abilities.join(" and ")}?`;
}
