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

import type { OwnPresenceApp } from "../adapters/appModule.ts";
import { findChatAppOf } from "../adapters/appModules.ts";
import { isChatAccountPaused, noteChatProblem } from "../adapters/chatReach.ts";
import { isDesktopAppOpen } from "../adapters/desktopApp.ts";
import { isMacOpen } from "../adapters/macPresence.ts";
import { reportSyncError } from "../adapters/syncAllProviders.ts";
import { readOwnFace } from "../store/ownFace.ts";
import { OwnPresenceChoices, type ShownAccount } from "../store/ownPresenceChoices.ts";
import type { OwnPresenceState, StatusLine } from "../store/ownPresenceState.ts";
import type { PersonPresence } from "../store/peoplePresence.ts";
import type { StoreDb } from "../store/StoreDb.ts";

const LOOK_EVERY_MS = 60_000;
/** Right after a start no app is signed in yet, and until then the owner looks offline. */
const LOOK_FOR_SIGN_IN_EVERY_MS = 3000;
/** An app takes someone as gone when it hears nothing for some minutes. */
const TELL_ONLINE_EVERY_MS = 2 * 60_000;
const GONE_AFTER_MS = 5 * 60_000;
/** How long quitting waits to say goodbye. The apps also find out by themselves. */
const GOODBYE_MS = 2000;

interface OwnPresenceOptions {
  readonly store: StoreDb;
  readonly mode: "live" | "local-fixtures";
  readonly nowMs: () => number;
  readonly isOffline: () => boolean;
  readonly isWindowOpen: () => boolean;
  readonly onChanged: () => void;
}

function findApp(accountId: string): OwnPresenceApp {
  const app = findChatAppOf(accountId)?.ownPresence;
  if (app === undefined) throw new Error(`Nobody can be shown as there on ${accountId}`);
  return app;
}

/**
 * Shows others on each account whether the owner is there: online while this Mac is open, busy with
 * a status the owner set, or out of office. A meeting only shows on the account whose calendar has
 * it.
 */
export class OwnPresence {
  private readonly options: OwnPresenceOptions;
  private readonly choices: OwnPresenceChoices;
  private readonly endpointId = NodeCrypto.randomUUID();
  /** By account, when it was last told that this Mac is there. */
  private readonly onlineToldAtMs = new Map<string, number>();
  /** Accounts that show a status the owner set in the app itself, instead of a meeting. */
  private readonly keepsOwn = new Set<string>();
  private readonly askedIdentity = new Set<string>();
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
    this.choices = new OwnPresenceChoices({
      ...options,
      isSignedIn: (id) => findApp(id).isSignedIn(id),
    });
  }

  start(): void {
    void this.follow();
    const accounts = this.choices.listAccounts();
    const isWaitingForSignIn =
      accounts.length > 0 && !accounts.some(({ id }) => findApp(id).isSignedIn(id));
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
      outOfOffice: this.choices.describeAway(state),
      accounts: accounts.map((account) => this.describe(account, state)),
    };
  }

  private describe(account: ShownAccount, state: OwnPresenceState): OwnPresenceAccount {
    const { id: accountId, source, label, address } = account;
    const shows = this.findShown(account, state);
    const givesWay =
      this.keepsOwn.has(accountId) &&
      this.choices.findWantedStatus(account, state)?.isMeeting === true;
    const isWaiting =
      this.options.mode === "live" && !givesWay && this.choices.isUntold(account, state);
    const isThere = this.options.mode === "local-fixtures" || this.isThere(accountId);
    const busyUntilMs = shows === "busy" ? this.choices.findMeeting(account)?.untilMs : undefined;
    return { accountId, source, label, address, shows, busyUntilMs, isWaiting, isThere };
  }

  private findShown(account: ShownAccount, state: OwnPresenceState): OwnPresenceAccount["shows"] {
    const accountId = account.id;
    if (state.status !== undefined) return "status";
    if (this.choices.isAway(accountId, state)) return "outOfOffice";
    if (this.options.mode === "local-fixtures") return "online";
    if (account.source === "slack" && this.showsMeeting(account)) return "busy";
    if (!this.isThere(accountId)) return "offline";
    const seen = this.seen.get(accountId);
    if (seen === "outOfOffice" && !this.choices.isUntold(account, state)) return "outOfOffice";
    return seen === "busy" || seen === "meeting" ? "busy" : "online";
  }

  /** Slack only shows a meeting as a status, which stays there while the owner is offline. */
  private showsMeeting(account: ShownAccount): boolean {
    return !this.keepsOwn.has(account.id) && this.choices.findMeeting(account) !== undefined;
  }

  private isThere(accountId: string): boolean {
    const toldAtMs = this.onlineToldAtMs.get(accountId) ?? 0;
    return Date.now() - toldAtMs <= GONE_AFTER_MS && this.seen.get(accountId) !== "offline";
  }

  private change(change: Partial<Pick<OwnPresenceState, "status" | "outOfOffice">>): void {
    this.choices.change(change);
    this.options.onChanged();
    void this.follow();
  }

  /** Looked at before every request, because each one before it takes a while. */
  private canReach(accountId: string): boolean {
    const isOff = this.isStopped || this.options.isOffline();
    return !isOff && findApp(accountId).isSignedIn(accountId) && !isChatAccountPaused(accountId);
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
    const accounts = this.choices.listAccounts();
    const shownIds = accounts.map(({ id }) => id);
    const { timesLeft } = this;
    const isOpen = shownIds.length > 0 && isDesktopAppOpen(dataDir) && (await isMacOpen());
    const isThere = () => isOpen && timesLeft === this.timesLeft;
    const goneIds = [...this.askedAtMs.keys()].filter(
      (id) =>
        !isThere() ||
        this.options.isOffline() ||
        !shownIds.includes(id) ||
        !findApp(id).isSignedIn(id),
    );
    await Promise.all(goneIds.map((id) => this.tellGone(id)));
    await Promise.all([
      ...accounts.map((account) => this.followAccount(account, isThere)),
      ...this.choices.listLeftIds().map((id) => this.takeBack(id)),
    ]);
    if (JSON.stringify(this.view()) !== before) this.options.onChanged();
  }

  private async followAccount(shown: ShownAccount, isThere: () => boolean): Promise<void> {
    const accountId = shown.id;
    const find = () => this.choices.listAccounts().find(({ id }) => id === accountId) ?? shown;
    const isShown = () => this.choices.listAccounts().some(({ id }) => id === accountId);
    const steps = [
      () => (isThere() ? this.tellOnline(accountId) : undefined),
      () => this.tellStatus(accountId, this.choices.findWantedStatus(find(), this.choices.read())),
      () => this.tellAway(accountId, this.choices.findWantedAway(shown, this.choices.read())),
      () => (isThere() ? this.lookHowShown(accountId) : undefined),
      () => this.learnIdentity(accountId),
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
    for (const step of steps) {
      if (!this.canReach(accountId) || !isWanted()) return;
      try {
        await step();
      } catch (err) {
        noteChatProblem(accountId, err);
        reportSyncError("own-presence", err);
      }
    }
  }

  private async tellOnline(accountId: string): Promise<void> {
    const toldAtMs = this.onlineToldAtMs.get(accountId) ?? 0;
    if (Date.now() - toldAtMs < TELL_ONLINE_EVERY_MS - LOOK_EVERY_MS / 2) return;
    const { timesLeft } = this;
    this.askedAtMs.set(accountId, Date.now());
    const asking = findApp(accountId).tellOnline(accountId, this.endpointId);
    this.asking.set(accountId, asking);
    await asking;
    if (timesLeft === this.timesLeft) this.onlineToldAtMs.set(accountId, Date.now());
  }

  /** Tried again on the next look when it fails, until the account finds out by itself. */
  private async tellGone(accountId: string): Promise<void> {
    this.onlineToldAtMs.delete(accountId);
    this.seen.delete(accountId);
    const app = findApp(accountId);
    app.hangUp?.(accountId);
    const askedAtMs = this.askedAtMs.get(accountId) ?? 0;
    if (Date.now() - askedAtMs > GONE_AFTER_MS) this.askedAtMs.delete(accountId);
    if (this.options.isOffline() || !app.isSignedIn(accountId)) return;
    await this.asking.get(accountId)?.catch(() => undefined);
    app.hangUp?.(accountId);
    if (isChatAccountPaused(accountId)) return;
    try {
      await app.tellGone?.(accountId, this.endpointId);
    } catch (err) {
      noteChatProblem(accountId, err);
      return;
    }
    if (this.askedAtMs.get(accountId) === askedAtMs) this.askedAtMs.delete(accountId);
  }

  /** Asks until it is answered once in a run, as this hardly ever changes. */
  private async learnIdentity(accountId: string): Promise<void> {
    if (this.askedIdentity.has(accountId)) return;
    this.choices.noteIdentity(accountId, await findApp(accountId).readIdentity(accountId));
    this.askedIdentity.add(accountId);
  }

  /** While a status is on Teams is always busy, which only says that the owner is there. */
  private async lookHowShown(accountId: string): Promise<void> {
    if (!this.options.isWindowOpen()) return;
    const seen = await findApp(accountId).readShown(accountId);
    if (seen === undefined) return;
    const isCovered = this.choices.read().status !== undefined && seen !== "offline";
    this.seen.set(accountId, isCovered ? "online" : seen);
  }

  private async tellStatus(accountId: string, wanted: StatusLine | undefined): Promise<void> {
    const kind = "toldStatus";
    if (this.choices.isTold({ kind, accountId }, wanted)) {
      this.choices.takeOverTold({ kind, accountId });
      this.keepsOwn.delete(accountId);
      return;
    }
    const toldLines = this.choices.readToldStatus(accountId);
    await this.choices.tell({ kind, accountId }, wanted, async () => {
      const isShown = await findApp(accountId).setStatus(accountId, wanted, toldLines);
      if (isShown) this.keepsOwn.delete(accountId);
      else this.keepsOwn.add(accountId);
      return isShown;
    });
  }

  private async tellAway(accountId: string, wanted: OutOfOffice | undefined): Promise<void> {
    const kind = "toldOutOfOffice";
    if (this.choices.isTold({ kind, accountId }, wanted)) return;
    if (wanted !== undefined && !this.choices.canReply()) return;
    const { setOutOfOffice } = findApp(accountId);
    if (setOutOfOffice === undefined) return;
    const before = this.choices.readToldAway(accountId);
    await this.choices.tell({ kind, accountId }, wanted, async () => {
      await setOutOfOffice(accountId, wanted, before);
      return true;
    });
  }
}
