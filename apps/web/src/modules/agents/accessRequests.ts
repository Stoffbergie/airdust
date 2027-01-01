import type {
  AccessRequestView,
  AgentIcon,
  AgentLevel,
  AgentRights,
  WorkspaceSnapshot,
} from "@airdust/contracts";
import {
  AGENT_LEVELS,
  findSendingKind,
  isWidened,
  NO_RIGHTS,
  type SendingKind,
  withoutLooseRights,
} from "@airdust/shared/agents/agentRights";

import type { AccountSummary, AgentConnection } from "../../workspace/workspaceTypes.ts";
import type { AccountGroup } from "../accounts/accountGroups.ts";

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

const SENDS_BY_ITSELF: Record<SendingKind, string> = {
  messages: "It sends messages by itself, to anyone. They leave at once.",
  events: "It adds events and invites anyone by itself. Invites leave at once.",
  both: "It sends messages and invites by itself, to anyone. They leave at once.",
};

const SENDING_ABILITIES: Record<SendingKind, string> = {
  messages: "send messages by itself",
  events: "add events and invite people by itself",
  both: "send messages and invites by itself",
};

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
function listRequestGroups(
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
    return SENDS_BY_ITSELF[findSendingKind(write)];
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

/** Everything that a request adds, in words. Empty for a request that adds nothing. */
function describeAdded(waiting: WaitingRequest, groups: ReadonlyArray<AccountGroup>): string {
  const adds = (right: AgentLevel) => keepAdded(waiting, groups, right).length > 0;
  const sendingIds = keepAdded(waiting, groups, "write").flatMap(({ accounts }) =>
    accounts.map(({ id }) => id),
  );
  const abilities = [
    ...(sendingIds.length > 0 ? [SENDING_ABILITIES[findSendingKind(sendingIds)]] : []),
    ...(adds("read") ? [nameReading(waiting, groups)] : []),
    ...(adds("draft") && sendingIds.length === 0 ? ["write drafts"] : []),
  ];
  return abilities.join(" and ");
}

/** Puts everything a request adds in one question. */
export function askQuestion(waiting: WaitingRequest, groups: ReadonlyArray<AccountGroup>): string {
  const added = describeAdded(waiting, groups);
  const { name } = waiting.request;
  return added === "" ? `${name} asks for access` : `Let ${name} ${added}?`;
}

/** Says in a few words what was asked in one go. */
export function describeAsked(
  [first, ...others]: RequestGroup,
  groups: ReadonlyArray<AccountGroup>,
): string {
  if (others.length > 0) return `${String(others.length + 1)} agents ask to connect`;
  const added = describeAdded(first, groups);
  return added === "" ? "Asks for access" : `Asks to ${added}`;
}

/** What waits for a yes or no. Nothing can be answered while the key of the agents is in trouble. */
export function listWaitingRequests(
  snapshot: Pick<WorkspaceSnapshot, "accessRequests" | "agents" | "agentKeyProblem"> | null,
): ReadonlyArray<RequestGroup> {
  if (snapshot === null || snapshot.agentKeyProblem !== undefined) return [];
  return listRequestGroups(snapshot.accessRequests ?? [], snapshot.agents);
}

/** The request that is open beside the inbox. */
export function findOpenRequest(
  snapshot: Parameters<typeof listWaitingRequests>[0],
  place: { readonly section: string; readonly openRequestId: string | null },
): RequestGroup | undefined {
  if (place.section !== "inbox" || place.openRequestId === null) return undefined;
  return listWaitingRequests(snapshot).find((group) =>
    group.some(({ request }) => request.id === place.openRequestId),
  );
}

/** Opens a request beside the inbox, in place of what was open there. */
export function openRequest(
  ws: {
    readonly setSection: (section: "inbox") => void;
    readonly setAccountFilter: (
      accountId: null,
      options: { readonly clearSelection: boolean },
    ) => void;
    readonly setOpenRequestId: (id: string) => void;
  },
  requestId: string,
): void {
  ws.setSection("inbox");
  ws.setAccountFilter(null, { clearSelection: true });
  ws.setOpenRequestId(requestId);
}
