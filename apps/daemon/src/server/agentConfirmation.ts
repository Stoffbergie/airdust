import type { AgentRights } from "@airdust/contracts";
import { isWidened } from "@airdust/shared/agentRights";
import { KnownFailure } from "@airdust/shared/knownFailure";

import {
  type GrantableAccount,
  queryKnownAccounts,
  readSignedRights,
} from "../store/AgentConnectionQueries.ts";
import { limitNewRights, planAgentChange, planAgentGrant } from "../store/AgentSourceMutations.ts";
import { sqlGet } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import type { AccessRequests } from "./AccessRequests.ts";
import { decodeAgentChange, readAnswers, readNewRights, str } from "./rpcHelpers.ts";

/** Outcome of evaluating whether an RPC invocation requires confirmation on the desktop. */
export type ConfirmationRequirement =
  | { readonly required: false }
  | { readonly required: true; readonly reason: string; readonly fingerprint: string };

function sanitizeLabel(raw: unknown, fallback: string): string {
  const text = typeof raw === "string" ? raw : "";
  const cleaned = text
    .replace(/[\x00-\x1f\x7f"“”\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g, "")
    .trim();
  return cleaned.length > 0 ? cleaned.slice(0, 64) : fallback;
}

const STATE_NOTES = { on: "", off: " (off now)", gone: " (no longer set up)" };

function describeAccount(account: GrantableAccount): string {
  const name = `"${sanitizeLabel(account.name, account.id)}"${STATE_NOTES[account.state]}`;
  return account.isPrivate ? `private ${name}` : name;
}

function summarizeAccess(granted: ReadonlyArray<GrantableAccount>): string {
  if (granted.length === 0) {
    return "no account access";
  }
  const mustBeNamed = (acc: GrantableAccount) => acc.isPrivate || acc.state !== "on";
  const named = granted.filter(mustBeNamed);
  const ordered = [...named, ...granted.filter((acc) => !mustBeNamed(acc))];
  const visibleCount = Math.max(3, named.length);
  const shown = ordered.slice(0, visibleCount).map(describeAccount).join(", ");
  const hiddenCount = granted.length - visibleCount;
  return `access to ${shown}${hiddenCount > 0 ? ` (+${String(hiddenCount)} more)` : ""}`;
}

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

function nameAccounts(store: StoreDb, ids: ReadonlyArray<string>): string {
  return new Intl.ListFormat("en").format(findAccounts(store, ids).map(describeAccount));
}

function describeDrafting(store: StoreDb, accountIds: ReadonlyArray<string>): string {
  return `write drafts for you in ${nameAccounts(store, accountIds)}`;
}

/** Says that a connection sends by itself, from which accounts and to whom. */
function describeSending(store: StoreDb, { write }: AgentRights): string {
  const known = new Map(queryKnownAccounts(store.db).map(({ id, source }) => [id, source]));
  const calendars = write.filter((id) => known.get(id) === "calendar");
  const others = write.filter((id) => known.get(id) !== "calendar");
  const abilities = [
    ...(others.length > 0
      ? [`send messages by itself from ${nameAccounts(store, others)} to anyone`]
      : []),
    ...(calendars.length > 0
      ? [`add events by itself to ${nameAccounts(store, calendars)} and invite anyone`]
      : []),
  ];
  return abilities.join(", and ");
}

/** Says everything a connection gets, for one that is new or comes back. */
function describeAll(store: StoreDb, rights: AgentRights): string {
  const { read, draft, write } = rights;
  const access = summarizeAccess(findAccounts(store, read));
  const draftOnly = draft.filter((id) => !write.includes(id));
  const abilities = [
    ...(write.length > 0 ? [describeSending(store, rights)] : []),
    ...(draftOnly.length > 0 ? [describeDrafting(store, draftOnly)] : []),
  ];
  return abilities.length > 0 ? `${access} and let it ${abilities.join(", and ")}` : access;
}

/** Says what a connection gets on top of what it had. The most it can do with that comes first. */
function describeWidening(
  store: StoreDb,
  name: string,
  before: AgentRights,
  after: AgentRights,
): string {
  const added = (right: "read" | "draft" | "write") =>
    after[right].filter((id) => !before[right].includes(id));
  const draftOnly = added("draft").filter((id) => !after.write.includes(id));
  const abilities = [
    ...(added("write").length > 0 ? [describeSending(store, after)] : []),
    ...(draftOnly.length > 0 ? [describeDrafting(store, draftOnly)] : []),
    ...(added("read").length > 0 ? [`read ${nameAccounts(store, added("read"))}`] : []),
  ];
  return `let “${name}” ${abilities.join(", and ")}`;
}

export function evaluateConnect(
  store: StoreDb,
  params: Record<string, unknown>,
): ConfirmationRequirement {
  store.requireMacSecret();
  const clientLabel = sanitizeLabel(params["clientLabel"], "Local agent");
  const rights = limitNewRights(store, readNewRights(params));
  return {
    required: true,
    reason: `connect agent “${clientLabel}” with ${describeAll(store, rights)}`,
    fingerprint: JSON.stringify([rights, findAccounts(store, rights.read)]),
  };
}

/** Asks about exactly the rights that the window showed, whatever the assistant asked for. */
function evaluateApproval(
  store: StoreDb,
  accessRequests: AccessRequests,
  params: Record<string, unknown>,
): { readonly reason: string; readonly fingerprint: string } {
  store.requireMacSecret();
  const { id, asker } = accessRequests.requireWaiting(str(params, "requestId"));
  const wanted = readNewRights(params);
  if (!("agentId" in asker)) {
    const rights = limitNewRights(store, wanted);
    if (rights.read.length === 0) throw new KnownFailure("Choose an account first");
    return {
      reason: `connect agent “${sanitizeLabel(asker.name, "agent")}” with ${describeAll(store, rights)}`,
      fingerprint: JSON.stringify([id, rights, findAccounts(store, rights.read)]),
    };
  }
  const { row, before, after } = planAgentGrant(store, asker.agentId, wanted);
  if (!isWidened(before, after))
    throw new KnownFailure("This gives it nothing it does not have already");
  return {
    reason: describeWidening(store, sanitizeLabel(row.name, "agent"), before, after),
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
    reason: answers.map(({ reason }) => reason).join("; and "),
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
    reason: describeWidening(store, sanitizeLabel(row.name, "agent"), before, after),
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
    reason: `restore “${sanitizeLabel(conn.name, "agent")}” with ${describeAll(store, rights)}`,
    fingerprint: JSON.stringify([agentId, conn.revoked, rights, findAccounts(store, rights.read)]),
  };
}
