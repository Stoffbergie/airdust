import type { AgentIcon, AgentRights } from "@airdust/contracts";

import { setAgentIcon } from "../store/AgentIcons.ts";
import { addAgent, grantAgentRights } from "../store/AgentSourceMutations.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { type AccessRequests, isLessThanAsked } from "./AccessRequests.ts";

/**
 * Gives an assistant the rights and the icon the owner saw and agreed to, and returns its
 * connection.
 */
export function approveAccessRequest(
  host: { readonly store: StoreDb; readonly accessRequests: AccessRequests },
  requestId: string,
  { rights, icon }: { readonly rights: AgentRights; readonly icon: AgentIcon | undefined },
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
  const { name: clientLabel, tokenHash } = asker;
  const agentId = store.transaction(() => {
    const newId = addAgent(store, { clientLabel, rights, tokenHash });
    setAgentIcon(store, newId, icon);
    return newId;
  });
  accessRequests.settle(requestId, "approved", isReduced);
  return agentId;
}
