// @effect-diagnostics nodeBuiltinImport:off globalDate:off globalTimers:off
import * as NodeCrypto from "node:crypto";
import * as NodePath from "node:path";
import * as NodeTimersPromises from "node:timers/promises";

import type {
  OutOfOffice,
  OwnPresenceAccount,
  OwnPresenceView,
  OwnStatus,
} from "@airdust/contracts";

import { isChatAccountPaused, noteChatProblem } from "../adapters/chatReach.ts";
import { isDesktopAppOpen } from "../adapters/desktopApp.ts";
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
import { OwnPresenceChoices, type ShownAccount } from "../store/ownPresenceChoices.ts";
import { findMeetingEndMs, type OwnPresenceState } from "../store/ownPresenceState.ts";
import type { PersonPresence } from "../store/peoplePresence.ts";
import type { StoreDb } from "../store/StoreDb.ts";

const LOOK_EVERY_MS = 60_000;
/** Right after a start Teams is not signed in yet, and until then the owner looks offline. */
const LOOK_FOR_SIGN_IN_EVERY_MS = 3000;
/** Teams takes someone as gone when it hears nothing for some minutes. */
const TELL_ONLINE_EVERY_MS = 2 * 60_000;
const GONE_AFTER_MS = 5 * 60_000;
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

/**
 * Shows others on each account whether the owner is there: online while this Mac is open, busy with
 * a status the owner set, or out of office. Teams itself adds the meetings of its own calendar, so
 * a meeting never reaches another account.
 */
export class OwnPresence {
  private readonly options: OwnPresenceOptions;
  private readonly choices: OwnPresenceChoices;
  private readonly endpointId = NodeCrypto.randomUUID();
  /** By account, when it was last told that this Mac is there. */
  private readonly onlineToldAtMs = new Map<string, number>();
  /** By account, when it was last asked to show this Mac, until it knows that this Mac is gone. */
  private readonly askedAtMs = new Map<string, number>();
  private readonly asking = new Map<string, Promise<void>>();
  private readonly seen = new Map<string, PersonPresence>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private running: Promise<void> | undefined;
  private isAskedAgain = false;
  private isStopped = false;
  private timesLeft = 0;

  constructor(options: OwnPresenceOptions) {
    this.options = options;
    this.choices = new OwnPresenceChoices(options);
  }

  start(): void {
    void this.follow();
    const isWaitingForSignIn = !isTeamsSessionUnlocked() && this.choices.listAccounts().length > 0;
    const waitMs = isWaitingForSignIn ? LOOK_FOR_SIGN_IN_EVERY_MS : LOOK_EVERY_MS;
    this.timer = setTimeout(() => this.start(), waitMs).unref();
  }

  /** Ends all this and says goodbye, while the accounts are still signed in. */
  async stop(): Promise<void> {
    this.isStopped = true;
    clearTimeout(this.timer);
    await this.leave();
  }

  /** Tells the accounts that this Mac is gone, for as long as there is time to. */
  async leave(): Promise<void> {
    this.timesLeft += 1;
    const goodbyes = [...this.askedAtMs.keys()].map((id) => this.tellGone(id));
    if (goodbyes.length === 0) return;
    const late = NodeTimersPromises.setTimeout(GOODBYE_MS, undefined, { ref: false });
    await Promise.race([Promise.all(goodbyes), late]);
  }

  setStatus(status: OwnStatus | undefined): void {
    this.change({ status });
  }

  setOutOfOffice(outOfOffice: OutOfOffice | undefined): void {
    if (outOfOffice !== undefined) this.choices.requireReplies();
    this.change({ outOfOffice });
  }

  view(): OwnPresenceView | undefined {
    const accounts = this.choices.listAccounts();
    if (accounts.length === 0) return undefined;
    const state = this.choices.read();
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
    const { id: accountId, label, address } = account;
    const shows = this.findShown(accountId, state);
    const isWaiting =
      mode === "live" &&
      (this.choices.isUntold("toldStatus", accountId, state) ||
        this.choices.isUntold("toldOutOfOffice", accountId, state));
    const busyUntilMs = shows === "busy" ? findMeetingEndMs(store.db, address, nowMs()) : undefined;
    return { accountId, source: "teams", label, address, shows, busyUntilMs, isWaiting };
  }

  private findShown(accountId: string, state: OwnPresenceState): OwnPresenceAccount["shows"] {
    if (state.status !== undefined) return "status";
    if (this.choices.isAway(accountId, state)) return "outOfOffice";
    if (this.options.mode === "local-fixtures") return "online";
    const toldAtMs = this.onlineToldAtMs.get(accountId) ?? 0;
    const seen = this.seen.get(accountId);
    if (Date.now() - toldAtMs > GONE_AFTER_MS || seen === "offline") return "offline";
    return seen === "busy" || seen === "meeting" ? "busy" : "online";
  }

  private change(change: Partial<Pick<OwnPresenceState, "status" | "outOfOffice">>): void {
    this.choices.change(change);
    this.options.onChanged();
    void this.follow();
  }

  /** Looked at before every request, because each one before it takes a while. */
  private canReach(accountId: string): boolean {
    const isOff = this.isStopped || this.options.isOffline();
    return !isOff && isTeamsSessionUnlocked() && !isChatAccountPaused(accountId);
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
    const dataDir = NodePath.dirname(this.options.store.dbPath);
    const shownIds = this.choices.listAccounts().map(({ id }) => id);
    const { timesLeft } = this;
    const isOpen = shownIds.length > 0 && isDesktopAppOpen(dataDir) && (await isMacOpen());
    const isThere = () => isOpen && timesLeft === this.timesLeft;
    const goneIds = [...this.askedAtMs.keys()].filter(
      (id) => !isThere() || this.options.isOffline() || !shownIds.includes(id),
    );
    await Promise.all(goneIds.map((id) => this.tellGone(id)));
    await Promise.all([
      ...shownIds.map((id) => this.followAccount(id, isThere)),
      ...this.choices.listLeftIds().map((id) => this.takeBack(id)),
    ]);
    if (JSON.stringify(this.view()) !== before) this.options.onChanged();
  }

  private async followAccount(accountId: string, isThere: () => boolean): Promise<void> {
    const isShown = () => this.choices.listAccounts().some(({ id }) => id === accountId);
    const steps = [
      () => (isThere() ? this.tellOnline(accountId) : undefined),
      () => this.tellStatus(accountId, this.choices.read().status),
      () => this.tellAway(accountId, this.choices.findWantedAway(accountId, this.choices.read())),
      () => (isThere() ? this.lookHowShown(accountId) : undefined),
    ];
    await this.runSteps(accountId, steps, isShown);
  }

  /** Clears what an account still shows after the owner took it out. */
  private async takeBack(accountId: string): Promise<void> {
    const steps = [
      () => this.tellStatus(accountId, undefined),
      () => this.tellAway(accountId, undefined),
    ];
    await this.runSteps(accountId, steps, () => true);
  }

  private async runSteps(
    accountId: string,
    steps: ReadonlyArray<() => Promise<void> | undefined>,
    isWanted: () => boolean,
  ): Promise<void> {
    try {
      for (const step of steps) {
        if (!this.canReach(accountId) || !isWanted()) return;
        await step();
      }
    } catch (err) {
      noteChatProblem(accountId, err);
      reportSyncError("own-presence", err);
    }
  }

  private async tellOnline(accountId: string): Promise<void> {
    const toldAtMs = this.onlineToldAtMs.get(accountId) ?? 0;
    if (Date.now() - toldAtMs < TELL_ONLINE_EVERY_MS - LOOK_EVERY_MS / 2) return;
    const { timesLeft } = this;
    this.askedAtMs.set(accountId, Date.now());
    const asking = tellTeamsOnline(accountId, this.endpointId);
    this.asking.set(accountId, asking);
    await asking;
    if (timesLeft === this.timesLeft) this.onlineToldAtMs.set(accountId, Date.now());
  }

  /** Tried again on the next look when it fails, until the account finds out by itself. */
  private async tellGone(accountId: string): Promise<void> {
    this.onlineToldAtMs.delete(accountId);
    this.seen.delete(accountId);
    const askedAtMs = this.askedAtMs.get(accountId) ?? 0;
    if (Date.now() - askedAtMs > GONE_AFTER_MS) this.askedAtMs.delete(accountId);
    if (this.options.isOffline()) return;
    await this.asking.get(accountId)?.catch(() => undefined);
    try {
      await tellTeamsGone(accountId, this.endpointId);
    } catch {
      return;
    }
    if (this.askedAtMs.get(accountId) === askedAtMs) this.askedAtMs.delete(accountId);
  }

  private async lookHowShown(accountId: string): Promise<void> {
    if (this.choices.read().status !== undefined || !this.options.isWindowOpen()) return;
    const seen = await readTeamsOwnPresence(accountId);
    if (seen !== undefined) this.seen.set(accountId, seen);
  }

  private async tellStatus(accountId: string, wanted: OwnStatus | undefined): Promise<void> {
    const kind = "toldStatus";
    if (this.choices.read()[kind][accountId] === JSON.stringify(wanted)) return;
    await this.choices.tell({ kind, accountId }, wanted, () => setTeamsStatus(accountId, wanted));
  }

  private async tellAway(accountId: string, wanted: OutOfOffice | undefined): Promise<void> {
    const kind = "toldOutOfOffice";
    if (this.choices.read()[kind][accountId] === JSON.stringify(wanted)) return;
    if (wanted !== undefined && !this.choices.canReply()) return;
    const before = this.choices.readToldAway(accountId);
    await this.choices.tell({ kind, accountId }, wanted, () =>
      setTeamsOutOfOffice(accountId, wanted, before),
    );
  }
}
