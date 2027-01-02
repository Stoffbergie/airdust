import type { AgentLevel, AgentRights } from "@airdust/contracts";
import { isWidened } from "@airdust/shared/agents/agentRights";
import { KnownFailure } from "@airdust/shared/app/knownFailure";

import { decodeAgentChange, readAnswers, readNewRights, str } from "../../server/rpcHelpers.ts";
import { sqlGet } from "../../store/queryRows.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import type { AccessRequests } from "./AccessRequests.ts";
import { describeGrants, type Grant, sanitizeLabel } from "./confirmationWords.ts";
import {
  type GrantableAccount,
  queryKnownAccounts,
  readSignedRights,
} from "./store/AgentConnectionQueries.ts";
import { limitNewRights, planAgentChange, planAgentGrant } from "./store/AgentSourceMutations.ts";

/** Outcome of evaluating whether an RPC invocation requires confirmation on the desktop. */
export type ConfirmationRequirement =
  | { readonly required: false }
  | { readonly required: true; readonly reason: string; readonly fingerprint: string };

/**
 * Finds the accounts of a right, including ones that would be used again if they came back. An
 * account that is not there any more is named by its id.
 */
function findAccounts(store: StoreDb, ids: ReadonlyArray<string>): Array<GrantableAccount> {
  const known = new Map(queryKnownAccounts(store.db).map((acc) => [acc.id, acc]));
  return ids.map(
    (id) => known.get(id) ?? { id, name: id, isPrivate: false, readOnly: false, state: "gone" },
  );
}

function describe(store: StoreDb, ...grants: ReadonlyArray<Grant>): string {
  return describeGrants(grants, (ids) => findAccounts(store, ids));
}

function findAdded(before: AgentRights, after: AgentRights): AgentRights {
  const added = (right: AgentLevel) => after[right].filter((id) => !before[right].includes(id));
  return { read: added("read"), draft: added("draft"), write: added("write") };
}

export function evaluateConnect(
  store: StoreDb,
  params: Record<string, unknown>,
): ConfirmationRequirement {
  store.requireMacSecret();
  const name = sanitizeLabel(params["clientLabel"], "Local agent");
  const rights = limitNewRights(store, readNewRights(params));
  return {
    required: true,
    reason: describe(store, { kind: "connect", name, added: rights }),
    fingerprint: JSON.stringify([rights, findAccounts(store, rights.read)]),
  };
}

/** Asks about exactly the rights that the window showed, whatever the assistant asked for. */
function evaluateApproval(
  store: StoreDb,
  accessRequests: AccessRequests,
  params: Record<string, unknown>,
): { readonly grant: Grant; readonly fingerprint: string } {
  store.requireMacSecret();
  const { id, asker } = accessRequests.requireWaiting(str(params, "requestId"));
  const wanted = readNewRights(params);
  if (!("agentId" in asker)) {
    const rights = limitNewRights(store, wanted);
    if (rights.read.length === 0) throw new KnownFailure("Choose an account first");
    return {
      grant: { kind: "connect", name: sanitizeLabel(asker.name, "agent"), added: rights },
      fingerprint: JSON.stringify([id, rights, findAccounts(store, rights.read)]),
    };
  }
  const { row, before, after } = planAgentGrant(store, asker.agentId, wanted);
  if (!isWidened(before, after))
    throw new KnownFailure("This gives it nothing it does not have already");
  return {
    grant: {
      kind: "widen",
      name: sanitizeLabel(row.name, "agent"),
      added: findAdded(before, after),
    },
    fingerprint: JSON.stringify([id, before, after, findAccounts(store, after.read)]),
  };
}

/** Asks once about all that was asked in one go, and names what each of them gets. */
export function evaluateApproveRequests(
  store: StoreDb,
  accessRequests: AccessRequests,
  params: Record<string, unknown>,
): ConfirmationRequirement {
  const answers = readAnswers(params).map((answer) =>
    evaluateApproval(store, accessRequests, answer),
  );
  return {
    required: true,
    reason: describe(store, ...answers.map(({ grant }) => grant)),
    fingerprint: JSON.stringify(answers.map(({ fingerprint }) => fingerprint)),
  };
}

export function evaluateAgentChange(
  store: StoreDb,
  params: Record<string, unknown>,
): ConfirmationRequirement {
  const { row, before, after } = planAgentChange(
    store,
    str(params, "agentId"),
    decodeAgentChange(params["change"]),
  );
  if (!isWidened(before, after)) return { required: false };
  return {
    required: true,
    reason: describe(store, {
      kind: "widen",
      name: sanitizeLabel(row.name, "agent"),
      added: findAdded(before, after),
    }),
    fingerprint: JSON.stringify([row.revoked, before, after, findAccounts(store, after.read)]),
  };
}

export function evaluateSetRevoked(
  store: StoreDb,
  params: Record<string, unknown>,
): ConfirmationRequirement {
  if (params["revoked"] === true) {
    return { required: false };
  }
  store.requireMacSecret();
  const agentId = str(params, "agentId");
  const conn = sqlGet<{
    readonly name: string;
    readonly account_ids_json: string;
    readonly groups_json: string;
    readonly revoked: number;
  }>(
    store.db,
    `SELECT name, account_ids_json, groups_json, revoked FROM connections WHERE id = ?`,
    agentId,
  );
  if (conn === undefined || conn.revoked === 0) {
    return { required: false };
  }
  const rights = readSignedRights(conn);
  return {
    required: true,
    reason: describe(store, {
      kind: "restore",
      name: sanitizeLabel(conn.name, "agent"),
      added: rights,
    }),
    fingerprint: JSON.stringify([agentId, conn.revoked, rights, findAccounts(store, rights.read)]),
  };
}
