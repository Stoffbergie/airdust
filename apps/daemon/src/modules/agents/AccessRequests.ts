// @effect-diagnostics nodeBuiltinImport:off globalDate:off cryptoRandomUUID:off
import * as NodeCrypto from "node:crypto";

import type { AccessRequestView, AgentIcon, AgentLevel, AgentRights } from "@airdust/contracts";
import { isSameIcon } from "@airdust/shared/agents/agentIcon";
import { isWidened, NO_RIGHTS } from "@airdust/shared/agents/agentRights";
import { KnownFailure } from "@airdust/shared/app/knownFailure";

import { sqlGet } from "../../store/queryRows.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import {
  type GrantableAccount,
  hasValidSignature,
  queryGrantableAccounts,
  readSignedRights,
  type SignedConnectionRow,
} from "./store/AgentConnectionQueries.ts";
import { isIconTaken } from "./store/AgentIcons.ts";
import { limitNewRights } from "./store/AgentSourceMutations.ts";
import { loadSigned, saveSigned } from "./store/SignedState.ts";

const KEPT_ID = "access_requests";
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
  | {
      readonly tokenHash: string;
      readonly name: string;
      readonly icon?: AgentIcon | undefined;
    };

/** What an assistant asks for, in its own words. */
export interface AccessWish {
  readonly reason: string;
  readonly level: AgentLevel;
  /** Kinds of apps, or the ids, names or addresses of accounts. Empty means the usual ones. */
  readonly accounts: ReadonlyArray<string>;
}

/** What one assistant asks for. */
export interface AskedAccess extends AccessWish {
  readonly asker: AccessAsker;
}

type AccessRequestState = "waiting" | "approved" | "declined" | "expired";

export interface AccessRequest extends AskedAccess {
  readonly id: string;
  /** Shared by what was asked in one go, and answered in one go. */
  readonly groupId: string;
  readonly askedAtMs: number;
  readonly state: AccessRequestState;
  /** Whether the owner agreed to only a part of it. */
  readonly isReduced: boolean;
  /** Whether the assistant was told the answer. Not kept for requests of older versions. */
  readonly isHeard?: boolean;
}

/** A request the owner agreed to, and whether only to a part of it. */
interface ApprovedRequest {
  readonly request: AccessRequest;
  readonly isReduced: boolean;
}

function isSameAsker(one: AskerId, other: AskerId): boolean {
  if ("agentId" in one) return "agentId" in other && one.agentId === other.agentId;
  return "tokenHash" in other && one.tokenHash === other.tokenHash;
}

function countGroups(requests: ReadonlyArray<AccessRequest>): number {
  return new Set(requests.map(({ groupId }) => groupId)).size;
}

/** Why nothing more can be asked now, or nothing when it can. */
function findRefusal(asker: AccessAsker, recent: ReadonlyArray<AccessRequest>): string | undefined {
  const isConnected = "agentId" in asker;
  const limit = isConnected ? LIMITS.connected : LIMITS.unknown;
  const own = recent.filter((request) =>
    isConnected ? isSameAsker(request.asker, asker) : "tokenHash" in request.asker,
  );
  if (countGroups(own.filter(({ state }) => state === "waiting")) >= limit.waiting) {
    return isConnected
      ? "Your last request still waits for the person, at the top of Chats in Airdust"
      : "Too many requests wait for the person already, at the top of Chats in Airdust";
  }
  const agreed = own.filter(({ state }) => state === "approved");
  if (countGroups(own) - countGroups(agreed) < limit.refused) return undefined;
  return "This was asked too often today without a yes. The person can change access by hand in Airdust, in Settings under Agents";
}

/**
 * What assistants asked the owner for, kept across restarts. It is signed, so that nothing outside
 * Airdust can change a request between the asking and the answer. What is asked never changes.
 */
export class AccessRequests {
  private readonly store: StoreDb;
  private requests: ReadonlyArray<AccessRequest> | undefined;

  constructor(store: StoreDb) {
    this.store = store;
  }

  /** Waits with reading until the key is there, because nothing can be checked without it. */
  private readKept(): ReadonlyArray<AccessRequest> {
    if (this.requests === undefined && this.store.macKeyProblem === undefined) {
      this.requests = loadSigned<ReadonlyArray<AccessRequest>>(this.store, KEPT_ID, []);
    }
    return this.requests ?? [];
  }

  private keep(requests: ReadonlyArray<AccessRequest>): void {
    saveSigned(this.store, KEPT_ID, requests);
    this.requests = requests;
  }

  /** Every request that is kept, the newest last. */
  private readRecent(): ReadonlyArray<AccessRequest> {
    const nowMs = Date.now();
    return this.readKept()
      .filter(({ askedAtMs }) => nowMs - askedAtMs < KEPT_MS)
      .map((request) =>
        request.state === "waiting" && nowMs - request.askedAtMs >= DAY_MS
          ? { ...request, state: "expired" as const }
          : request,
      );
  }

  /** Keeps what is asked in one go for the owner, or says why that cannot be asked now. */
  add(...asked: readonly [AskedAccess, ...ReadonlyArray<AskedAccess>]): string | undefined {
    const nowMs = Date.now();
    const recent = this.readRecent();
    const today = recent.filter(({ askedAtMs }) => nowMs - askedAtMs < DAY_MS);
    const refusal = findRefusal(asked[0].asker, today);
    if (refusal !== undefined) return refusal;
    const groupId = NodeCrypto.randomUUID();
    const added = asked.map((one): AccessRequest => ({
      ...one,
      id: NodeCrypto.randomUUID(),
      groupId,
      askedAtMs: nowMs,
      state: "waiting",
      isReduced: false,
      isHeard: false,
    }));
    this.keep([...recent, ...added]);
    return undefined;
  }

  /** The last request of an assistant, which can have asked before and after it was connected. */
  findLast(...askers: ReadonlyArray<AskerId>): AccessRequest | undefined {
    return this.readRecent().findLast((request) =>
      askers.some((asker) => isSameAsker(request.asker, asker)),
    );
  }

  /** Keeps that an assistant was told the answer to a request, so that it is told once. */
  noteHeard(requestId: string): void {
    this.keep(
      this.readRecent().map((one) => (one.id === requestId ? { ...one, isHeard: true } : one)),
    );
  }

  listWaiting(): ReadonlyArray<AccessRequest> {
    return this.readRecent().filter(({ state }) => state === "waiting");
  }

  requireWaiting(requestId: string): AccessRequest {
    const request = this.listWaiting().find(({ id }) => id === requestId);
    if (request === undefined) throw new KnownFailure("This request does not wait any more");
    return request;
  }

  /** Declines what still waits of what was asked in one go. */
  declineGroup(groupId: string): void {
    this.keep(this.settleGroups(new Set([groupId]), new Map()));
  }

  /**
   * Approves these requests together with what they give, all of it or nothing, and declines what
   * was asked with them and has no answer.
   */
  approve<Given>(answers: ReadonlyArray<ApprovedRequest>, give: () => Given): Given {
    const groupIds = new Set(answers.map(({ request }) => request.groupId));
    const approved = new Map(answers.map(({ request, isReduced }) => [request.id, isReduced]));
    const settled = this.settleGroups(groupIds, approved);
    const given = this.store.transaction(() => {
      const result = give();
      saveSigned(this.store, KEPT_ID, settled);
      return result;
    });
    this.requests = settled;
    return given;
  }

  /** Answers what still waits in these groups. What is not approved is declined. */
  private settleGroups(
    groupIds: ReadonlySet<string>,
    isReducedById: ReadonlyMap<string, boolean>,
  ): ReadonlyArray<AccessRequest> {
    return this.readRecent().map((request): AccessRequest => {
      if (request.state !== "waiting" || !groupIds.has(request.groupId)) return request;
      const isReduced = isReducedById.get(request.id);
      if (isReduced === undefined) return { ...request, state: "declined" };
      return { ...request, state: "approved", isReduced };
    });
  }
}

/** Whether an account is what an assistant means with a kind of app, an id, a name or an address. */
function isMeant({ id, name, source, isPrivate }: GrantableAccount, wanted: string): boolean {
  const spoken = name.toLowerCase();
  const ownName = spoken.replace(`${source} `, "").replace(/ \(.*\)$/, "");
  const privateNames = source === "whatsapp" ? [ownName, source] : [ownName];
  const parts = isPrivate ? privateNames : [source, ...spoken.split(/[\s()]+/)];
  return [id.toLowerCase(), spoken, ...parts].includes(wanted.toLowerCase());
}

/**
 * Finds accounts by what an assistant calls them. A private one has to be named itself, and
 * WhatsApp goes by the name of the app, because its own name is a phone number.
 */
function findAccounts(
  accounts: ReadonlyArray<GrantableAccount>,
  wanted: string,
): ReadonlyArray<GrantableAccount> {
  return accounts.filter((account) => isMeant(account, wanted));
}

/** The accounts a request is about: those it names, or else the ones the connection has. */
function findWantedIds(
  request: AccessWish,
  before: AgentRights | undefined,
  accounts: ReadonlyArray<GrantableAccount>,
): ReadonlyArray<string> {
  if (request.accounts.length > 0) {
    return request.accounts.flatMap((one) => findAccounts(accounts, one).map(({ id }) => id));
  }
  const readNow = accounts.filter(({ id }) => before?.read.includes(id) === true);
  const offered = readNow.length > 0 ? readNow : accounts.filter(({ isPrivate }) => !isPrivate);
  return offered.map(({ id }) => id);
}

function planWanted(
  store: StoreDb,
  request: AccessWish,
  before: AgentRights | undefined,
  accounts: ReadonlyArray<GrantableAccount> = queryGrantableAccounts(store.db),
): Pick<AccessRequestView, "wanted" | "unknownAccounts"> {
  const ids = findWantedIds(request, before, accounts);
  const rights = before ?? NO_RIGHTS;
  const wanted = {
    read: [...rights.read, ...ids],
    draft: request.level === "read" ? rights.draft : [...rights.draft, ...ids],
    write: request.level === "write" ? [...rights.write, ...ids] : rights.write,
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

/** Whether an assistant gets less than it asked for when the owner agrees to these rights. */
export function isLessThanAsked(
  store: StoreDb,
  request: AccessRequest,
  granted: AgentRights,
): boolean {
  const { asker } = request;
  const before = "agentId" in asker ? readConnection(store, asker.agentId)?.rights : undefined;
  const { wanted } = planWanted(store, request, before);
  const after = {
    read: [...granted.read, ...(before?.read ?? [])],
    draft: [...granted.draft, ...(before?.draft ?? [])],
    write: [...granted.write, ...(before?.write ?? [])],
  };
  const accounts = queryGrantableAccounts(store.db);
  const levelIds = new Set(after[request.level]);
  const reachesLevel =
    request.accounts.length === 0
      ? findWantedIds(request, before, accounts).some((id) => levelIds.has(id))
      : request.accounts.every((one) =>
          findAccounts(accounts, one).some(({ id }) => levelIds.has(id)),
        );
  return !reachesLevel || isWidened(after, wanted);
}

/** The icon that a new assistant asks for, unless that one is taken or somebody asked for it first. */
function readFreeIcon(
  store: StoreDb,
  { icon }: { readonly icon?: AgentIcon | undefined },
  earlier: ReadonlyArray<AccessRequest>,
): AgentIcon | undefined {
  if (icon === undefined || isIconTaken(store, icon)) return undefined;
  const isAskedFor = earlier.some(
    ({ asker }) =>
      !("agentId" in asker) && asker.icon !== undefined && isSameIcon(asker.icon, icon),
  );
  return isAskedFor ? undefined : icon;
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
  return waiting.flatMap((request, index): Array<AccessRequestView> => {
    const { id, groupId, asker, reason, askedAtMs: askedAt } = request;
    const view = { id, groupId, reason, askedAt };
    if (!("agentId" in asker)) {
      const { name } = asker;
      const icon = readFreeIcon(store, asker, waiting.slice(0, index));
      return [{ ...view, name, icon, ...planWanted(store, request, undefined) }];
    }
    const { agentId } = asker;
    const connection = readConnection(store, agentId);
    if (connection === undefined) return [];
    const { name, rights } = connection;
    return [{ ...view, agentId, name, ...planWanted(store, request, rights) }];
  });
}
