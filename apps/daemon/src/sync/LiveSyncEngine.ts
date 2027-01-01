// @effect-diagnostics globalDate:off globalTimers:off
import type { ChatSourceId } from "@airdust/contracts";

import { SystemTimeZone } from "../mac/systemTimeZone.ts";
import { probeFullDiskAccess } from "../modules/accounts/permissionsProbe.ts";
import { querySourceConfigs } from "../modules/agents/store/drafts/AgentDraftQueries.ts";
import { getCalendarApp } from "../modules/appModules.ts";
import type { CalendarReading } from "../modules/calendarApp.ts";
import { expectFirstChatListing } from "../modules/chat/list/chatOpenedConversations.ts";
import { ChatTrimmer } from "../modules/chat/messages/chatTrim.ts";
import { areChatRequestsPaused } from "../modules/chat/sync/chatReach.ts";
import {
  type ChatConnectResult,
  connectChatSource,
  followChatSwitches,
  listUnreadSignIns,
  lockAllChatSessions,
  refreshChatPeople,
  syncChatProviders,
} from "../modules/chat/sync/chatSyncCoordinator.ts";
import {
  hasFinishedFirstSync,
  markFirstSyncFinished,
} from "../modules/firstRun/store/FirstSyncState.ts";
import { Notifiers } from "../modules/notifications/Notifiers.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import type { LiveSyncState } from "../store/WorkspaceSnapshotQuery.ts";
import { BetweenPasses } from "./BetweenPasses.ts";
import type { Connectivity } from "./Connectivity.ts";
import { type PassNeed, readPassNeed } from "./passNeed.ts";
import { reportSyncError, runLiveSyncPass } from "./syncAllProviders.ts";
import { SyncHealth } from "./SyncHealth.ts";
import { SyncPace } from "./SyncPace.ts";

const FIRST_SYNC_DELAY_MS = 3000;

interface LiveSyncEngineOptions {
  readonly store: StoreDb;
  readonly intervalMs: number;
  readonly onChanged: () => void;
  /** Called for every chat that was read, which can be many in a row. */
  readonly onChatChanged: () => void;
  readonly runOutboxTick: () => Promise<void>;
  readonly connectivity: Connectivity;
  readonly isWindowOpen: () => boolean;
}

/** Keeps the store in step with local macOS sources while the daemon keeps answering requests. */
export class LiveSyncEngine {
  readonly calendar: CalendarReading;
  readonly notifiers: Notifiers;
  private readonly options: LiveSyncEngineOptions;
  readonly health = new SyncHealth();
  private readonly trimmer = new ChatTrimmer();
  private readonly pace: SyncPace;
  private notifiedProblems = "";
  private readonly timeZone = new SystemTimeZone();
  private firstSyncTimer: ReturnType<typeof setTimeout> | undefined;
  private syncTimer: ReturnType<typeof setInterval> | undefined;
  private readonly betweenPasses: BetweenPasses;
  private runningPass: Promise<void> | undefined;
  private queuedPass: Promise<void> | undefined;
  private mailReingestRequests = 0;
  private mailReingestsDone = 0;
  private readonly heldChats: Set<ChatSourceId>;
  private fullDiskAccess = probeFullDiskAccess("live");
  private readonly hadInitialSyncAtLaunch: boolean;
  private providerFirstSyncDone: boolean;
  private persistedFirstSync: boolean;
  private stopped = false;

  constructor(options: LiveSyncEngineOptions) {
    this.options = { ...options, isWindowOpen: () => options.isWindowOpen() && !this.pace.isAway };
    this.pace = new SyncPace({ need: () => this.readPassNeed(), catchUp: () => this.catchUp() });
    this.betweenPasses = new BetweenPasses(options);
    this.notifiers = new Notifiers(options, () => this.calendar.knowsInvites);
    this.heldChats = options.intervalMs > 0 ? listUnreadSignIns() : new Set();
    this.persistedFirstSync = hasFinishedFirstSync(options.store);
    this.hadInitialSyncAtLaunch = this.persistedFirstSync;
    this.providerFirstSyncDone = this.persistedFirstSync;
    this.calendar = getCalendarApp().startReading({
      ...options,
      health: this.health,
      onPassFinished: () => {
        this.maybePersistFirstSync();
        this.notifyWhenProblemsChange();
        this.notifiers.inbox.noteCalendarRead();
      },
    });
  }

  /**
   * Starts syncing shortly after launch, leaving the window time to load what is stored already.
   * Says whether there is anything to sync.
   */
  start(): boolean {
    if (this.options.intervalMs <= 0) return false;
    this.notifiers.start();
    expectFirstChatListing();
    this.firstSyncTimer = setTimeout(() => void this.tick(), FIRST_SYNC_DELAY_MS);
    this.syncTimer = setInterval(() => this.syncWhenDue(), this.options.intervalMs).unref();
    this.pace.start();
    this.betweenPasses.start({
      refreshChat: (sources) => this.refreshChat(sources),
      readCalendar: () => this.calendar.refresh(),
      readOthers: () => this.requestProviderSync({ reingestMail: false }),
      isWatched: () => !this.stopped && this.readPassNeed() !== "rest",
      canBeTold: () => this.notifiers.inbox.isOn && !this.pace.isAway,
      isWindowOpen: () => !this.stopped && this.options.isWindowOpen(),
      onChatChanged: this.notifyUnlessStopped,
    });
    return true;
  }

  stop(): void {
    this.stopped = true;
    this.options.connectivity.stop();
    this.calendar.stop();
    this.notifiers.stop();
    clearTimeout(this.firstSyncTimer);
    clearInterval(this.syncTimer);
    this.betweenPasses.stop();
    this.pace.stop();
    lockAllChatSessions();
  }

  state(): LiveSyncState {
    const canStillRead = this.options.intervalMs > 0 && this.fullDiskAccess !== "denied";
    const isCalendarOff = querySourceConfigs(this.options.store.db).calendar.isOff === true;
    const calendarFirstSyncPending =
      this.options.intervalMs > 0 &&
      !this.hadInitialSyncAtLaunch &&
      !isCalendarOff &&
      this.calendar.isInitialImportPending;
    return {
      eventKitStatus: this.calendar.permission,
      firstSyncPending: canStillRead && !this.providerFirstSyncDone,
      calendarFirstSyncPending,
      failingSources: this.health.failingSources(),
    };
  }

  /** Sources whose sign-ins were not read yet after launch; a message sent before would fail. */
  heldChatSources(): ReadonlySet<ChatSourceId> {
    return this.heldChats;
  }

  /** Resolves once a provider pass that began after this call has finished. */
  requestProviderSync(options: { readonly reingestMail: boolean }): Promise<void> {
    if (options.reingestMail) this.mailReingestRequests += 1;
    if (this.runningPass === undefined) return this.startPass();
    this.queuedPass ??= this.runningPass.then(() => {
      this.queuedPass = undefined;
      return this.runningPass ?? this.startPass();
    });
    return this.queuedPass;
  }

  connectChat(source: ChatSourceId, wantedAccountId?: string): Promise<ChatConnectResult> {
    const onChanged = this.notifyUnlessStopped;
    return connectChatSource(this.options.store, source, { onChanged, wantedAccountId });
  }

  /** Applies chat account switch changes right away, locking unused sign-ins even offline. */
  requestChatSync(disabledChatSource?: ChatSourceId): void {
    followChatSwitches(this.options.store, disabledChatSource);
    if (!this.stopped) void this.refreshChat();
  }

  private readonly notifyUnlessStopped = (): void => {
    if (!this.stopped) this.options.onChatChanged();
  };

  /** Resets chat trimming and kicks off a check after retention settings change. */
  restartTrimming(): void {
    this.trimmer.restart();
    if (!this.stopped && !areChatRequestsPaused()) void this.trimChats().catch(() => undefined);
  }

  private async trimChats(): Promise<void> {
    const { connectivity, store, onChanged } = this.options;
    const beforeTrim = store.revision;
    await this.trimmer.step(store, () => connectivity.isOffline());
    if (store.revision !== beforeTrim && !this.stopped) onChanged();
  }

  /** Reads everything again and sends what waits, right after a connection came back. */
  catchUp(): void {
    if (this.options.intervalMs > 0 && !this.stopped) void this.tick();
  }

  /** Reads at once what came in while no window was open, and the chats before the rest. */
  noteWindowOpened(): void {
    this.pace.noteWindowOpened();
    if (this.options.intervalMs <= 0 || this.stopped || !this.pace.needsPassForWindow()) return;
    this.syncTimer?.refresh();
    void this.tick();
  }

  /** Brings this Mac's sources up to date for an assistant, or says which may not be. */
  async catchUpForReader(options: { seesCalls: boolean }): Promise<string | undefined> {
    const lateFromMs = await this.pace.catchUpForReader();
    if (options.seesCalls) await this.betweenPasses.lookAtMeetings();
    return this.health.describeOutdated(this.options.store, lateFromMs);
  }

  private syncWhenDue(): void {
    if (this.pace.isPassDue()) void this.tick();
    else {
      this.pace.noteLeftOutPass();
      this.betweenPasses.look();
    }
  }

  private readPassNeed(): PassNeed {
    return readPassNeed({
      ...this.options,
      health: this.health,
      betweenPasses: this.betweenPasses,
      isFirstSyncDone: this.providerFirstSyncDone,
      canBeTold: this.notifiers.inbox.isOn && !this.pace.isAway,
      canReadMac: this.fullDiskAccess !== "denied",
    });
  }

  private async tick(): Promise<void> {
    await this.syncEverything().catch((err: unknown) => reportSyncError("sync", err));
  }

  private async syncEverything(): Promise<void> {
    const { connectivity, store } = this.options;
    connectivity.checkLink();
    const startedAtMs = performance.now();
    const startedWallMs = Date.now();
    if (this.timeZone.followChange()) this.calendar.reapplyEverything();
    const chatsPaused = areChatRequestsPaused();
    const chatRefresh = this.refreshChat();
    const isWanted = () => !this.stopped && this.options.isWindowOpen();
    const localTurn = this.pace.waitForLocalTurn(chatRefresh);
    const readInTurn = (read: () => Promise<void>) =>
      localTurn.then(() => (this.stopped ? undefined : read()));
    void readInTurn(async () => {
      if (isWanted()) await refreshChatPeople(store, isWanted, this.notifyUnlessStopped);
    }).catch((err: unknown) => reportSyncError("chat-people", err));
    const calendarRefresh = readInTurn(() => this.calendar.refresh());
    const providerSync = readInTurn(() => this.requestProviderSync({ reingestMail: false }));
    this.pace.notePass([providerSync, calendarRefresh]);
    await providerSync;
    if (!this.stopped && this.fullDiskAccess !== "denied") this.betweenPasses.followLocalNews();
    if (!this.stopped) void this.options.runOutboxTick();
    await chatRefresh;
    if (this.stopped) return;
    await this.trimChats();
    await connectivity.check();
    await calendarRefresh;
    const isComplete =
      !chatsPaused &&
      !areChatRequestsPaused() &&
      !this.health.failingSources().some((source) => source === "mail" || source === "calendar");
    if (!this.stopped) connectivity.noteSynced(startedAtMs, startedWallMs, isComplete);
  }

  private startPass(): Promise<void> {
    this.runningPass = this.runProviderSync()
      .catch((err: unknown) => reportSyncError("provider", err))
      .finally(() => {
        this.runningPass = undefined;
      });
    return this.runningPass;
  }

  /** Shows each source as it arrives on the first pass, and all changes together on later ones. */
  private async runProviderSync(): Promise<void> {
    const { store, onChanged } = this.options;
    const reingestRequests = this.mailReingestRequests;
    let notifiedRevision = store.revision;
    const notifyWhenStoreChanged = () => {
      if (store.revision === notifiedRevision || this.stopped) return;
      notifiedRevision = store.revision;
      onChanged();
    };
    this.fullDiskAccess = probeFullDiskAccess("live");
    const startedAtMs = performance.now();
    await runLiveSyncPass(store, {
      nowMs: Date.now(),
      health: this.health,
      canReadProtectedSources: this.fullDiskAccess !== "denied",
      reingestMail: reingestRequests > this.mailReingestsDone,
      shouldStop: () => this.stopped,
      onMailRead: () => {
        this.mailReingestsDone = reingestRequests;
        this.options.connectivity.noteMailRead(startedAtMs);
      },
      onProviderSynced: () => {
        if (!this.providerFirstSyncDone) notifyWhenStoreChanged();
      },
    });
    notifyWhenStoreChanged();
    this.notifyWhenProblemsChange();
    if (this.stopped || this.fullDiskAccess === "denied") return;
    const wasPending = !this.providerFirstSyncDone;
    this.providerFirstSyncDone = true;
    this.maybePersistFirstSync();
    if (wasPending) onChanged();
  }

  private maybePersistFirstSync(): void {
    if (this.persistedFirstSync || this.stopped || this.fullDiskAccess === "denied") return;
    if (!this.providerFirstSyncDone) return;
    try {
      const isCalendarOff = querySourceConfigs(this.options.store.db).calendar.isOff === true;
      if (!isCalendarOff && this.calendar.isInitialImportPending) return;
      markFirstSyncFinished(this.options.store, Date.now());
      this.persistedFirstSync = true;
    } catch (err: unknown) {
      reportSyncError("first-sync", err);
    }
  }

  /** Reaches the window when access is lost or a source starts failing, which changes no data. */
  private notifyWhenProblemsChange(): void {
    const problems = [
      this.fullDiskAccess,
      this.calendar.permission,
      String(this.calendar.isInitialImportPending),
      ...this.health.failingSources(),
    ].join(" ");
    if (problems === this.notifiedProblems || this.stopped) return;
    this.notifiedProblems = problems;
    this.options.onChanged();
  }

  /** Teams and Slack each go on by themselves, so the slower one never holds up the other. */
  private async refreshChat(sources?: ReadonlyArray<ChatSourceId>): Promise<void> {
    try {
      await syncChatProviders(this.options.store, {
        onChanged: this.notifyUnlessStopped,
        onSignInsRead: (source) => {
          if (this.heldChats.delete(source)) void this.options.runOutboxTick();
        },
        sources,
      });
    } catch (err) {
      reportSyncError("chat", err);
    }
  }
}
