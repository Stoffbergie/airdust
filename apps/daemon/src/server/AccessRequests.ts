// @effect-diagnostics nodeBuiltinImport:off globalDate:off cryptoRandomUUID:off
import * as NodeCrypto from "node:crypto";

import type { AccessRequestView, AgentLevel, AgentRights } from "@airdust/contracts";
import { isWidened, NO_RIGHTS } from "@airdust/shared/agentRights";

import {
  type GrantableAccount,
  hasValidSignature,
  queryGrantableAccounts,
  readSignedRights,
  type SignedConnectionRow,
} from "../store/AgentConnectionQueries.ts";
import { limitNewRights } from "../store/AgentSourceMutations.ts";
import { sqlGet } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";

const DAY_MS = 24 * 60 * 60_000;
/** How long a request is kept after it was asked, for an assistant that looks at the outcome. */
const KEPT_MS = 2 * DAY_MS;

/** How much may be asked in a day without the owner agreeing to any of it. */
const LIMITS = {
  connected: { waiting: 1, refused: 5 },
  unknown: { waiting: 3, refused: 10 },
};

/** Tells askers apart: a connection, or whoever holds a token that opens nothing yet. */
export type AskerId = { readonly agentId: string } | { readonly tokenHash: string };

/** Who asks. One that is not connected yet gives its own name. */
export type AccessAsker =
  | { readonly agentId: string }
  | { readonly tokenHash: string; readonly name: string };

/** What an assistant asks for, in its own words. */
export interface AccessWish {
  readonly reason: string;
  readonly level: AgentLevel;
  /** Kinds of apps, or the ids, names or addresses of accounts. Empty means the usual ones. */
  readonly accounts: ReadonlyArray<string>;
}

type AccessRequestState = "waiting" | "approved" | "declined" | "expired";

interface AccessRequest extends AccessWish {
  readonly id: string;
  readonly asker: AccessAsker;
  readonly askedAtMs: number;
  readonly state: AccessRequestState;
}

function isSameAsker(one: AskerId, other: AskerId): boolean {
  if ("agentId" in one) return "agentId" in other && one.agentId === other.agentId;
  return "tokenHash" in other && one.tokenHash === other.tokenHash;
}

/** Why nothing more can be asked now, or nothing when it can. */
function findRefusal(asker: AccessAsker, recent: ReadonlyArray<AccessRequest>): string | undefined {
  const isConnected = "agentId" in asker;
  const limit = isConnected ? LIMITS.connected : LIMITS.unknown;
  const own = recent.filter((request) =>
    isConnected ? isSameAsker(request.asker, asker) : "tokenHash" in request.asker,
  );
  if (own.filter(({ state }) => state === "waiting").length >= limit.waiting) {
    return isConnected
      ? "Your last request still waits for the person, in Airdust under Agents"
      : "Too many requests wait for the person already, in Airdust under Agents";
  }
  if (own.filter(({ state }) => state !== "approved").length < limit.refused) return undefined;
  return "This was asked too often today without a yes. The person can change access by hand in Airdust, under Agents";
}

/**
 * What assistants asked the owner for. It is only kept in memory, so that nothing outside Airdust
 * can change a request between the asking and the answer. A request never changes once it is made.
 */
export class AccessRequests {
  private requests: ReadonlyArray<AccessRequest> = [];

  /** Every request that is kept, the newest last. */
  private readRecent(): ReadonlyArray<AccessRequest> {
    const nowMs = Date.now();
    this.requests = this.requests
      .filter(({ askedAtMs }) => nowMs - askedAtMs < KEPT_MS)
      .map((request) =>
        request.state === "waiting" && nowMs - request.askedAtMs >= DAY_MS
          ? { ...request, state: "expired" }
          : request,
      );
    return this.requests;
  }

  /** Keeps a request for the owner, or says why it cannot be made now. */
  add(asker: AccessAsker, wish: AccessWish): string | undefined {
    const nowMs = Date.now();
    const today = this.readRecent().filter(({ askedAtMs }) => nowMs - askedAtMs < DAY_MS);
    const refusal = findRefusal(asker, today);
    if (refusal !== undefined) return refusal;
    const id = NodeCrypto.randomUUID();
    const request: AccessRequest = { ...wish, id, asker, askedAtMs: nowMs, state: "waiting" };
    this.requests = [...this.requests, request];
    return undefined;
  }

  /** What became of the last request of an assistant. */
  findState(asker: AskerId): AccessRequestState | undefined {
    return this.readRecent().findLast((request) => isSameAsker(request.asker, asker))?.state;
  }

  listWaiting(): ReadonlyArray<AccessRequest> {
    return this.readRecent().filter(({ state }) => state === "waiting");
  }

  requireWaiting(requestId: string): AccessRequest {
    const request = this.listWaiting().find(({ id }) => id === requestId);
    if (request === undefined) throw new Error("This request does not wait any more");
    return request;
  }

  settle(requestId: string, state: "approved" | "declined"): void {
    const { id } = this.requireWaiting(requestId);
    this.requests = this.requests.map((request) =>
      request.id === id ? { ...request, state } : request,
    );
  }
}

/** Whether an account is what an assistant means with a kind of app, an id, a name or an address. */
function isMeant({ id, name, source, isPrivate }: GrantableAccount, wanted: string): boolean {
  const spoken = name.toLowerCase();
  const ownName = spoken.replace(`${source} `, "").replace(/ \(.*\)$/, "");
  const parts = isPrivate ? [ownName] : [source, ...spoken.split(/[\s()]+/)];
  return [id.toLowerCase(), spoken, ...parts].includes(wanted.toLowerCase());
}

/** Finds accounts by what an assistant calls them. A private one has to be named itself. */
function findAccounts(
  accounts: ReadonlyArray<GrantableAccount>,
  wanted: string,
): ReadonlyArray<GrantableAccount> {
  return accounts.filter((account) => isMeant(account, wanted));
}

function planWanted(
  store: StoreDb,
  request: AccessWish,
  before: AgentRights | undefined,
  accounts: ReadonlyArray<GrantableAccount> = queryGrantableAccounts(store.db),
): Pick<AccessRequestView, "wanted" | "unknownAccounts"> {
  const readNow = accounts.filter(({ id }) => before?.read.includes(id) === true);
  const offered = readNow.length > 0 ? readNow : accounts.filter(({ isPrivate }) => !isPrivate);
  const usual = offered.map(({ id }) => id);
  const named = request.accounts.flatMap((wanted) => findAccounts(accounts, wanted));
  const ids = request.accounts.length === 0 ? usual : named.map(({ id }) => id);
  const rights = before ?? NO_RIGHTS;
  const wanted = {
    read: [...rights.read, ...ids],
    draft: request.level === "read" ? rights.draft : [...rights.draft, ...ids],
    write: request.level === "write" ? [...rights.write, ...ids] : rights.write,
    sendPolicy: rights.sendPolicy,
  };
  return {
    wanted: limitNewRights(store, wanted, rights),
    unknownAccounts: request.accounts.filter((one) => findAccounts(accounts, one).length === 0),
  };
}

function readConnection(store: StoreDb, agentId: string) {
  const row = sqlGet<SignedConnectionRow & { readonly name: string }>(
    store.db,
    `SELECT id, name, token_hash, account_ids_json, groups_json, send_policy, revoked, auth_generation, mac
     FROM connections WHERE id = ? AND revoked = 0`,
    agentId,
  );
  if (row === undefined || !hasValidSignature(store, row)) return undefined;
  return { name: row.name, rights: readSignedRights(row) };
}

/**
 * Whether a connection has everything it asks for already. This only looks at the accounts it
 * reads, and a kind of app always goes to the owner, so that the answer never depends on others.
 */
export function hasAlready(store: StoreDb, agentId: string, wish: AccessWish): boolean {
  const connection = readConnection(store, agentId);
  if (connection === undefined) return false;
  const { rights } = connection;
  const own = queryGrantableAccounts(store.db).filter(({ id }) => rights.read.includes(id));
  if (own.length === 0) return false;
  const ownWords = new Set(own.flatMap(({ id, name }) => [id.toLowerCase(), name.toLowerCase()]));
  if (!wish.accounts.every((wanted) => ownWords.has(wanted.toLowerCase()))) return false;
  return !isWidened(rights, planWanted(store, wish, rights, own).wanted);
}

/**
 * Shows the owner what waits for an answer, leaving out connections that are gone or revoked.
 * Nothing shows while agents are paused, because nothing can be approved then.
 */
export function listAccessRequests(
  store: StoreDb,
  requests: AccessRequests,
): Array<AccessRequestView> | undefined {
  const waiting = requests.listWaiting();
  if (waiting.length === 0 || store.macKeyProblem !== undefined) return undefined;
  return waiting.flatMap((request) => {
    const { id, asker, reason, askedAtMs: askedAt } = request;
    const view = { id, reason, askedAt };
    if (!("agentId" in asker)) {
      return [{ ...view, name: asker.name, ...planWanted(store, request, undefined) }];
    }
    const { agentId } = asker;
    const connection = readConnection(store, agentId);
    if (connection === undefined) return [];
    const { name, rights } = connection;
    return [{ ...view, agentId, name, ...planWanted(store, request, rights) }];
  });
}
