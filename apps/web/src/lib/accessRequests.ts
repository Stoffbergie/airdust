import type { AccessRequestView, AgentIcon, AgentLevel, AgentRights } from "@airdust/contracts";
import {
  AGENT_LEVELS,
  describeReceivers,
  isWidened,
  NO_RIGHTS,
  withoutLooseRights,
} from "@airdust/shared/agentRights";

import type { AccountGroup } from "./accountGroups.ts";
import type { AccountSummary, AgentConnection } from "./workspaceTypes.ts";

/** What waits for a yes or no, with the connection that asks for more when it is one. */
export interface WaitingRequest {
  readonly request: AccessRequestView;
  readonly agent: AgentConnection | undefined;
  readonly before: AgentRights;
}

/** What was asked in one go, to be answered in one go. */
export type RequestGroup = readonly [WaitingRequest, ...ReadonlyArray<WaitingRequest>];

/** What the person agrees to for one request. */
export interface RequestAnswer {
  readonly requestId: string;
  readonly rights: AgentRights;
  readonly icon: AgentIcon | undefined;
}

const MAX_NAMED_ACCOUNTS = 2;

/** Says as a sentence who gets what an agent sends by itself. */
function writeReceivers(rights: AgentRights): string {
  const receivers = describeReceivers(rights);
  if (rights.sendPolicy !== "any") return `Only ${receivers}.`;
  return `${receivers.charAt(0).toUpperCase()}${receivers.slice(1)}.`;
}

/** Keeps the accounts that fit, and leaves out a group in which none does. */
function filterGroups(
  groups: ReadonlyArray<AccountGroup>,
  isWanted: (account: AccountSummary) => boolean,
): ReadonlyArray<AccountGroup> {
  return groups.flatMap((group) => {
    const accounts = group.accounts.filter(isWanted);
    return accounts.length === 0 ? [] : [{ ...group, accounts }];
  });
}

/** Puts each request beside the connection that made it, and those asked in one go together. */
export function listRequestGroups(
  requests: ReadonlyArray<AccessRequestView>,
  agents: ReadonlyArray<AgentConnection>,
): ReadonlyArray<RequestGroup> {
  const waiting = requests.map((request): WaitingRequest => {
    const agent = agents.find(({ id }) => id === request.agentId);
    return { request, agent, before: agent?.rights ?? NO_RIGHTS };
  });
  const byGroup = Map.groupBy(waiting, ({ request }) => request.groupId);
  return [...byGroup.values()].flatMap(([first, ...others]) =>
    first === undefined ? [] : [[first, ...others] as const],
  );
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

/** The ids of the accounts in which a request adds something. */
function findAddedIds({ request, before }: WaitingRequest): ReadonlySet<string> {
  const added = AGENT_LEVELS.flatMap((level) => {
    const hadIds = new Set(before[level]);
    return request.wanted[level].filter((id) => !hadIds.has(id));
  });
  return new Set(added);
}

/** The accounts in which a request adds something. */
export function listRequested(
  waiting: WaitingRequest,
  groups: ReadonlyArray<AccountGroup>,
): ReadonlyArray<AccountGroup> {
  const addedIds = findAddedIds(waiting);
  return filterGroups(groups, ({ id }) => addedIds.has(id));
}

/** Says what the most that would be given means for the person. */
export function describeGrant(waiting: WaitingRequest, chosen: AgentRights): string {
  const { before } = waiting;
  if (!isWidened(before, chosen)) {
    return before.read.length === 0
      ? "Nothing, so it will not be connected."
      : "Nothing more than it has now.";
  }
  const hadIds = new Set(before.write);
  const write = chosen.write.filter((id) => !hadIds.has(id));
  if (write.length > 0) {
    return `It sends answers by itself. ${writeReceivers({ ...chosen, write })} You get a minute to stop each one.`;
  }
  const addedIds = findAddedIds(waiting);
  const isDrafting = chosen.draft.some((id) => addedIds.has(id));
  return isDrafting ? "Its drafts wait in Airdust until you send them." : "It only reads there.";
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
