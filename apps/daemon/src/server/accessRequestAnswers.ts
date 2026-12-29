import type { AgentRights } from "@airdust/contracts";

import { addAgent, grantAgentRights } from "../store/AgentSourceMutations.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { type AccessRequests, isLessThanAsked } from "./AccessRequests.ts";

/** Gives an assistant the rights the owner saw and agreed to, and returns its connection. */
export function approveAccessRequest(
  host: { readonly store: StoreDb; readonly accessRequests: AccessRequests },
  requestId: string,
  rights: AgentRights,
): string {
  const { store, accessRequests } = host;
  const request = accessRequests.requireWaiting(requestId);
  const { asker } = request;
  const isReduced = isLessThanAsked(store, request, rights);
  if ("agentId" in asker) {
    grantAgentRights(store, asker.agentId, rights);
    accessRequests.settle(requestId, "approved", isReduced);
    return asker.agentId;
  }
  const agentId = addAgent(store, { clientLabel: asker.name, rights, tokenHash: asker.tokenHash });
  accessRequests.settle(requestId, "approved", isReduced);
  return agentId;
}
