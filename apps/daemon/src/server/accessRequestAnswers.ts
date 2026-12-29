import type { AgentIcon, AgentRights } from "@airdust/contracts";

import { setAgentIcon } from "../store/AgentIcons.ts";
import { addAgent, grantAgentRights } from "../store/AgentSourceMutations.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { type AccessRequest, type AccessRequests, isLessThanAsked } from "./AccessRequests.ts";
import { readAnswers, readChosenIcon, readNewRights, str } from "./rpcHelpers.ts";

interface AnswerHost {
  readonly store: StoreDb;
  readonly accessRequests: AccessRequests;
}

/** Gives an assistant what the owner saw and agreed to, and returns its connection. */
function grantRequest(
  store: StoreDb,
  { asker }: AccessRequest,
  { rights, icon }: { readonly rights: AgentRights; readonly icon: AgentIcon | undefined },
): string {
  if ("agentId" in asker) {
    grantAgentRights(store, asker.agentId, rights);
    return asker.agentId;
  }
  const { name: clientLabel, tokenHash } = asker;
  const agentId = addAgent(store, { clientLabel, rights, tokenHash });
  setAgentIcon(store, agentId, icon);
  return agentId;
}

/**
 * Gives what the owner agreed to for requests that were asked in one go, all of it or nothing, and
 * returns the connections. What was asked with them and has no answer is declined.
 */
export function approveAccessRequests(
  { store, accessRequests }: AnswerHost,
  params: Record<string, unknown>,
): ReadonlyArray<string> {
  const answers = readAnswers(params).map((answer) => {
    const request = accessRequests.requireWaiting(str(answer, "requestId"));
    const rights = readNewRights(answer);
    const isReduced = isLessThanAsked(store, request, rights);
    return { request, rights, icon: readChosenIcon(answer), isReduced };
  });
  const agentIds = store.transaction(() =>
    answers.map(({ request, ...given }) => grantRequest(store, request, given)),
  );
  for (const { request, isReduced } of answers) {
    accessRequests.settle(request.id, "approved", isReduced);
  }
  for (const { request } of answers) accessRequests.declineGroup(request.groupId);
  return agentIds;
}
