// @effect-diagnostics globalDate:off globalTimers:off
import type { ChatSourceId } from "@airdust/contracts";

import { expectFirstChatListing } from "../adapters/chatOpenedConversations.ts";
import { areChatRequestsPaused } from "../adapters/chatReach.ts";
import {
  type ChatConnectResult,
  connectChatSource,
  forgetUnusedChatSignIns,
  lockAllChatSessions,
  refreshChatPeople,
  syncChatProviders,
} from "../adapters/chatSyncCoordinator.ts";
import { ChatTrimmer } from "../adapters/chatTrim.ts";
import { probeFullDiskAccess } from "../adapters/permissionsProbe.ts";
import { reportSyncError, runLiveSyncPass } from "../adapters/syncAllProviders.ts";
import { SyncHealth } from "../adapters/SyncHealth.ts";
import { hasMessageUnderway } from "../outbox/sendGrace.ts";
import { querySourceConfigs } from "../store/AgentDraftQueries.ts";
import { hasFinishedFirstSync, markFirstSyncFinished } from "../store/FirstSyncState.ts";
import { wakeDueSnoozedItems } from "../store/InboxMutations.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import type { LiveSyncState } from "../store/WorkspaceSnapshotQuery.ts";
import { CalendarSync } from "./CalendarSync.ts";
import type { Connectivity } from "./Connectivity.ts";
import { SyncPace } from "./SyncPace.ts";
import { SystemTimeZone } from "./systemTimeZone.ts";
import { keepTeamsSignedIn } from "./teamsSignInLook.ts";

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
  readonly calendar: CalendarSync;
  private readonly options: LiveSyncEngineOptions;
  private readonly health = new SyncHealth();
  private readonly trimmer = new ChatTrimmer();
  private readonly pace: SyncPace;
  private notifiedProblems = "";
  private readonly timeZone = new SystemTimeZone();
  private firstSyncTimer: ReturnType<typeof setTimeout> | undefined;
  private syncTimer: ReturnType<typeof setInterval> | undefined;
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
    this.options = options;
    this.pace = new SyncPace({ isWatched: () => this.isWatched() });
    this.heldChats = new Set(options.intervalMs > 0 ? ["teams", "slack"] : []);
    this.persistedFirstSync = hasFinishedFirstSync(options.store);
    this.hadInitialSyncAtLaunch = this.persistedFirstSync;
    this.providerFirstSyncDone = this.persistedFirstSync;
    this.calendar = new CalendarSync({
      store: options.store,
      health: this.health,
      onChanged: options.onChanged,
      onPassFinished: () => {
        this.maybePersistFirstSync();
        this.notifyWhenProblemsChange();
      },
    });
  }

  /**
   * Starts syncing shortly after launch, leaving the window time to load what is stored already.
   * Says whether there is anything to sync.
   */
  start(): boolean {
    if (this.options.intervalMs <= 0) return false;
    expectFirstChatListing();
    this.firstSyncTimer = setTimeout(() => {
      this.renewTeams();
      void this.tick();
    }, FIRST_SYNC_DELAY_MS);
    this.syncTimer = setInterval(() => {
      this.renewTeams();
      this.syncWhenDue();
    }, this.options.intervalMs).unref();
    return true;
  }

  stop(): void {
    this.stopped = true;
    this.options.connectivity.stop();
    this.calendar.stop();
    clearTimeout(this.firstSyncTimer);
    clearInterval(this.syncTimer);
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

  connectChat(source: ChatSourceId): Promise<ChatConnectResult> {
    return connectChatSource(this.options.store, source, this.notifyUnlessStopped);
  }

  /** Applies chat account switch changes right away, locking unused sign-ins even offline. */
  requestChatSync(disabledChatSource?: ChatSourceId): void {
    forgetUnusedChatSignIns(this.options.store, disabledChatSource);
    if (!this.stopped && !areChatRequestsPaused()) void this.refreshChat();
  }

  private readonly notifyUnlessStopped = (): void => {
    if (!this.stopped) this.options.onChatChanged();
  };

  /** Resets chat trimming and kicks off a check after retention settings change. */
  restartTrimming(): void {
    this.trimmer.restart();
    if (!this.stopped && !areChatRequestsPaused() && !this.options.connectivity.isOffline()) {
      void this.trimmer
        .step(this.options.store)
        .then(() => {
          if (!this.stopped) this.options.onChanged();
        })
        .catch(() => undefined);
    }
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
  async catchUpForReader(): Promise<string | undefined> {
    if (this.pace.isBehind()) this.catchUp();
    this.pace.noteReader();
    return this.health.describeOutdated(this.options.store, await this.pace.waitForCatchUp());
  }

  /** What is on time by itself, such as a snoozed item, does not wait for the next pass. */
  private syncWhenDue(): void {
    if (this.pace.isPassDue()) {
      void this.tick();
      return;
    }
    this.pace.noteLeftOutPass();
    try {
      this.noticeConnection();
      wakeDueSnoozedItems(this.options.store, Date.now());
    } catch (err) {
      reportSyncError("sync", err);
    }
  }

  /** While offline, also asks whether the network leads anywhere again, as a pass would. */
  private noticeConnection(): void {
    const { connectivity } = this.options;
    if (!connectivity.isOffline()) {
      connectivity.checkLink();
      return;
    }
    void connectivity.check().catch((err: unknown) => reportSyncError("connection", err));
  }

  /** Whether every pass counts: someone looks, or something still has to arrive or go out. */
  private isWatched(): boolean {
    return (
      this.options.isWindowOpen() ||
      (!this.providerFirstSyncDone && this.fullDiskAccess !== "denied") ||
      this.options.connectivity.view().state === "syncing" ||
      hasMessageUnderway(this.options.store, Date.now())
    );
  }

  private async tick(): Promise<void> {
    try {
      await this.syncEverything();
    } catch (err) {
      reportSyncError("sync", err);
    }
  }

  private async syncEverything(): Promise<void> {
    const { connectivity, store } = this.options;
    connectivity.checkLink();
    const startedAtMs = performance.now();
    const startedWallMs = Date.now();
    if (this.timeZone.followChange()) this.calendar.reapplyEverything();
    const chatsPaused = areChatRequestsPaused();
    const chatRefresh = chatsPaused ? Promise.resolve() : this.refreshChat();
    const isWanted = () => !this.stopped && !areChatRequestsPaused() && this.options.isWindowOpen();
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
    if (!this.stopped) await this.options.runOutboxTick();
    await chatRefresh;
    if (this.stopped) return;
    if (!connectivity.isOffline()) {
      const beforeTrim = store.revision;
      await this.trimmer.step(store, () => connectivity.isOffline());
      if (store.revision !== beforeTrim && !this.stopped) {
        this.options.onChanged();
      }
    }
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
    ];
    const summary = problems.join(" ");
    if (summary === this.notifiedProblems || this.stopped) return;
    this.notifiedProblems = summary;
    this.options.onChanged();
  }

  /** Runs beside the passes, as a sign-in also ends on time while nobody looks. */
  private renewTeams(): void {
    void keepTeamsSignedIn({
      ...this.options,
      isStopped: () => this.stopped,
      refreshChat: () => this.refreshChat(),
    });
  }

  /** Teams and Slack each go on by themselves, so the slower one never holds up the other. */
  private async refreshChat(): Promise<void> {
    try {
      await syncChatProviders(this.options.store, {
        onChanged: this.notifyUnlessStopped,
        onSignInsRead: (source) => {
          if (this.heldChats.delete(source)) void this.options.runOutboxTick();
        },
      });
    } catch (err) {
      reportSyncError("chat", err);
    }
  }
}
