// @effect-diagnostics nodeBuiltinImport:off globalDate:off globalTimers:off
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeTimersPromises from "node:timers/promises";

import type {
  OutOfOffice,
  OwnPresenceAccount,
  OwnPresenceView,
  OwnStatus,
} from "@airdust/contracts";

import { areChatRequestsPaused } from "../adapters/chatReach.ts";
import { isMacOpen } from "../adapters/macPresence.ts";
import { reportSyncError } from "../adapters/syncAllProviders.ts";
import {
  readTeamsOwnPresence,
  setTeamsOutOfOffice,
  setTeamsStatus,
  tellTeamsGone,
  tellTeamsOnline,
} from "../adapters/teams/teamsOwnPresence.ts";
import { isTeamsSessionUnlocked } from "../adapters/teams/tokenStore.ts";
import { readOwnFace } from "../store/ownFace.ts";
import {
  findMeetingEndMs,
  type OwnPresenceState,
  readOwnPresenceState,
  saveOwnPresenceState,
} from "../store/ownPresenceState.ts";
import type { PersonPresence } from "../store/peoplePresence.ts";
import { sqlAll } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";

/** This file next to the store names the accounts, one on each line. Without it all this is off. */
const ACCOUNTS_FILE = "own-presence";
const LOOK_EVERY_MS = 60_000;
/** Right after a start Teams is not signed in yet, and until then the owner looks offline. */
const LOOK_FOR_SIGN_IN_EVERY_MS = 3000;
/** Teams takes someone as gone when it hears nothing for some minutes. */
const TELL_ONLINE_EVERY_MS = 2 * 60_000;
/** How long quitting waits to say goodbye. Teams also finds out by itself. */
const GOODBYE_MS = 2000;

interface OwnPresenceOptions {
  readonly store: StoreDb;
  readonly mode: "live" | "local-fixtures";
  readonly nowMs: () => number;
  readonly isOffline: () => boolean;
  readonly isWindowOpen: () => boolean;
  readonly onChanged: () => void;
}

interface ShownAccount {
  readonly id: string;
  readonly label: string;
  readonly address: string;
}

type ToldKind = "toldStatus" | "toldOutOfOffice";

/** Leaves out the accounts that know of this choice. Those that know an older one stay. */
function forgetTold(
  told: Readonly<Record<string, string>>,
  choice: OwnStatus | OutOfOffice | undefined,
) {
  const known = JSON.stringify(choice);
  return Object.fromEntries(Object.entries(told).filter(([, choiceTold]) => choiceTold !== known));
}

/**
 * Shows others on each account whether the owner is there: online while this Mac is open, busy with
 * a status the owner set, or out of office. Teams itself adds the meetings of its own calendar, so
 * a meeting never reaches another account.
 */
export class OwnPresence {
  private readonly options: OwnPresenceOptions;
  private readonly endpointId = NodeCrypto.randomUUID();
  /** By account, when it was last told that this Mac is there. */
  private readonly onlineToldAtMs = new Map<string, number>();
  private readonly seen = new Map<string, PersonPresence>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private running: Promise<void> | undefined;
  private isAskedAgain = false;
  private isStopped = false;

  constructor(options: OwnPresenceOptions) {
    this.options = options;
  }

  start(): void {
    void this.follow();
    const isWaitingForSignIn = !isTeamsSessionUnlocked() && this.listAccounts().length > 0;
    const waitMs = isWaitingForSignIn ? LOOK_FOR_SIGN_IN_EVERY_MS : LOOK_EVERY_MS;
    this.timer = setTimeout(() => this.start(), waitMs).unref();
  }

  /** Tells the accounts that this Mac is gone, for as long as there is time to. */
  async stop(): Promise<void> {
    this.isStopped = true;
    clearTimeout(this.timer);
    const goodbyes = [...this.onlineToldAtMs.keys()].map((id) => this.tellGone(id));
    if (goodbyes.length === 0) return;
    const late = NodeTimersPromises.setTimeout(GOODBYE_MS, undefined, { ref: false });
    await Promise.race([Promise.all(goodbyes), late]);
  }

  setStatus(status: OwnStatus | undefined): void {
    this.change({ status });
  }

  setOutOfOffice(outOfOffice: OutOfOffice | undefined): void {
    this.change({ outOfOffice });
  }

  view(): OwnPresenceView | undefined {
    const accounts = this.listAccounts();
    if (accounts.length === 0) return undefined;
    const state = this.readState();
    const accountIds = accounts.map(({ id }) => id);
    return {
      face: readOwnFace(this.options.store.db, accountIds),
      status: state.status,
      outOfOffice: state.outOfOffice,
      accounts: accounts.map((account) => this.describe(account, state)),
    };
  }

  private describe(account: ShownAccount, state: OwnPresenceState): OwnPresenceAccount {
    const { store, mode, nowMs } = this.options;
    const shows = this.findShown(account.id, state);
    const isWaiting =
      mode === "live" &&
      (this.isUntold("toldStatus", account.id, state) ||
        this.isUntold("toldOutOfOffice", account.id, state));
    const busyUntilMs =
      shows === "busy" ? findMeetingEndMs(store.db, account.address, nowMs()) : undefined;
    const { id: accountId, label, address } = account;
    return { accountId, source: "teams", label, address, shows, busyUntilMs, isWaiting };
  }

  private findShown(accountId: string, state: OwnPresenceState): OwnPresenceAccount["shows"] {
    const { outOfOffice, status } = state;
    const isAway =
      outOfOffice !== undefined &&
      outOfOffice.fromMs <= this.options.nowMs() &&
      outOfOffice.accountIds.includes(accountId);
    if (status !== undefined) return "status";
    if (isAway) return "outOfOffice";
    if (this.options.mode === "local-fixtures") return "online";
    if (!this.onlineToldAtMs.has(accountId)) return "offline";
    const seen = this.seen.get(accountId);
    return seen === "busy" || seen === "meeting" ? "busy" : "online";
  }

  /** What an account should be told, or nothing when there is nothing to show on it. */
  private findWanted(kind: ToldKind, accountId: string, state: OwnPresenceState) {
    if (kind === "toldStatus") return state.status;
    const isPicked = state.outOfOffice?.accountIds.includes(accountId) === true;
    return isPicked ? state.outOfOffice : undefined;
  }

  private isUntold(kind: ToldKind, accountId: string, state: OwnPresenceState): boolean {
    const wanted = this.findWanted(kind, accountId, state);
    const wantedText = wanted === undefined ? undefined : JSON.stringify(wanted);
    return state[kind][accountId] !== wantedText;
  }

  /** Reads what the owner chose. What ran out ended by itself on the accounts that knew of it. */
  private readState(): OwnPresenceState {
    const { store, nowMs } = this.options;
    const state = readOwnPresenceState(store.db);
    const { status, outOfOffice, toldStatus, toldOutOfOffice } = state;
    const isStatusOver = (status?.untilMs ?? Infinity) <= nowMs();
    const isBack = (outOfOffice?.backMs ?? Infinity) <= nowMs();
    return {
      status: isStatusOver ? undefined : status,
      toldStatus: isStatusOver ? forgetTold(toldStatus, status) : toldStatus,
      outOfOffice: isBack ? undefined : outOfOffice,
      toldOutOfOffice: isBack ? forgetTold(toldOutOfOffice, outOfOffice) : toldOutOfOffice,
    };
  }

  private change(change: Partial<Pick<OwnPresenceState, "status" | "outOfOffice">>): void {
    saveOwnPresenceState(this.options.store.db, { ...this.readState(), ...change });
    this.options.onChanged();
    void this.follow();
  }

  private listAccounts(): ReadonlyArray<ShownAccount> {
    const { store, mode } = this.options;
    const accounts = sqlAll<ShownAccount>(
      store.db,
      `SELECT id, COALESCE(NULLIF(label, ''), display_name) AS label, COALESCE(address, '') AS address
       FROM accounts WHERE source = 'teams' AND enabled = 1 AND id NOT LIKE '%:detected'
       ORDER BY label`,
    );
    if (mode === "local-fixtures") return accounts;
    const listPath = NodePath.join(NodePath.dirname(store.dbPath), ACCOUNTS_FILE);
    if (!NodeFS.existsSync(listPath)) return [];
    const wanted = NodeFS.readFileSync(listPath, "utf8").split("\n");
    return accounts.filter(({ id }) => wanted.includes(id));
  }

  /** Brings the accounts up to date, and once more when something changed meanwhile. */
  private async follow(): Promise<void> {
    if (this.options.mode !== "live" || this.isStopped) return;
    this.isAskedAgain = true;
    if (this.running !== undefined) return;
    while (this.isAskedAgain) {
      this.isAskedAgain = false;
      this.running = this.followOnce().catch((err: unknown) =>
        reportSyncError("own-presence", err),
      );
      await this.running;
    }
    this.running = undefined;
  }

  private async followOnce(): Promise<void> {
    const before = JSON.stringify(this.view());
    const accounts = this.listAccounts();
    const canTell =
      !this.options.isOffline() && isTeamsSessionUnlocked() && !areChatRequestsPaused("teams");
    const isOpen = canTell && accounts.length > 0 && (await isMacOpen());
    await Promise.all(
      [...this.onlineToldAtMs.keys()]
        .filter((id) => !canTell || !isOpen || !accounts.some((account) => account.id === id))
        .map((id) => this.tellGone(id)),
    );
    if (canTell) await Promise.all(accounts.map(({ id }) => this.followAccount(id, isOpen)));
    if (JSON.stringify(this.view()) !== before) this.options.onChanged();
  }

  private async followAccount(accountId: string, isOpen: boolean): Promise<void> {
    try {
      if (isOpen) await this.tellOnline(accountId);
      await this.tellChoice("toldStatus", accountId);
      await this.tellChoice("toldOutOfOffice", accountId);
      const hasStatus = this.readState().status !== undefined;
      if (!isOpen || hasStatus || !this.options.isWindowOpen()) return;
      const seen = await readTeamsOwnPresence(accountId);
      if (seen !== undefined) this.seen.set(accountId, seen);
    } catch (err) {
      reportSyncError("own-presence", err);
    }
  }

  private async tellOnline(accountId: string): Promise<void> {
    const toldAtMs = this.onlineToldAtMs.get(accountId) ?? 0;
    if (Date.now() - toldAtMs < TELL_ONLINE_EVERY_MS - LOOK_EVERY_MS / 2) return;
    await tellTeamsOnline(accountId, this.endpointId);
    this.onlineToldAtMs.set(accountId, Date.now());
  }

  private async tellGone(accountId: string): Promise<void> {
    this.onlineToldAtMs.delete(accountId);
    this.seen.delete(accountId);
    await tellTeamsGone(accountId, this.endpointId).catch(() => undefined);
  }

  /** Tells an account what the owner chose, unless it knows, and remembers that it does. */
  private async tellChoice(kind: ToldKind, accountId: string): Promise<void> {
    const state = this.readState();
    if (!this.isUntold(kind, accountId, state)) return;
    const wanted = this.findWanted(kind, accountId, state);
    if (kind === "toldStatus") await setTeamsStatus(accountId, state.status);
    else await setTeamsOutOfOffice(accountId, wanted as OutOfOffice | undefined);
    const now = this.readState();
    const { [accountId]: _known, ...others } = now[kind];
    const told = wanted === undefined ? others : { ...others, [accountId]: JSON.stringify(wanted) };
    saveOwnPresenceState(this.options.store.db, { ...now, [kind]: told });
  }
}
