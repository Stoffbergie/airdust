// @effect-diagnostics nodeBuiltinImport:off globalDate:off globalTimers:off
import * as NodePath from "node:path";

import type { LastRead } from "../modules/accounts/store/accountReadState.ts";
import { holdQueuedMessages, loadSafetyPolicy } from "../modules/accounts/store/SafetyPolicy.ts";
import { openAgentKey } from "../modules/agents/agentKey.ts";
import type { HandedFile } from "../modules/agents/agentUploads.ts";
import type { LocalAccessResult } from "../modules/agents/localAccess/ScopeGuard.ts";
import { LocalAgentCalls } from "../modules/agents/LocalAgentCalls.ts";
import type { GrantableAccount } from "../modules/agents/store/AgentConnectionQueries.ts";
import type { OutgoingFile } from "../modules/outbox/outgoingFiles.ts";
import { WritebackCoordinator } from "../modules/outbox/WritebackCoordinator.ts";
import { registerApps } from "../modules/registerApps.ts";
import { SearchLane } from "../modules/search/SearchLane.ts";
import { SnapshotParts } from "../store/SnapshotParts.ts";
import { StoreDb } from "../store/StoreDb.ts";
import { Connectivity } from "../sync/Connectivity.ts";
import { LiveSyncEngine } from "../sync/LiveSyncEngine.ts";
import { syncFixtureProviders } from "../sync/syncAllProviders.ts";
import { clearUpAtStart } from "./clearUpAtStart.ts";
import { dispatchDaemonRpc, finishRunningReads } from "./DaemonRpcHandlers.ts";
import { type LiveWriters, makeLiveWriters } from "./liveWriters.ts";

/** Options for bootstrapping the local `airdustd` runtime. */
export interface DaemonRuntimeOptions {
  /** Already resolved, migrated and locked by the server that owns it. */
  readonly dataDir: string;
  readonly mode?: "live" | "local-fixtures" | undefined;
  readonly allowSend?: boolean | undefined;
  readonly allowWriteback?: boolean | undefined;
  readonly macSecret?: string | undefined;
  readonly syncIntervalMs?: number | undefined;
  readonly isWindowOpen?: (() => boolean) | undefined;
}

const DEFAULT_FIXTURE_NOW_MS = Date.UTC(2026, 11, 8, 9, 45);
/** How often everything is read. */
export const DEFAULT_LIVE_SYNC_INTERVAL_MS = 15_000;
const CHAT_NEWS_GAP_MS = 2000;
/** Someone who just opened the window waits for its news, so chats then follow each other sooner. */
const CHAT_NEWS_GAP_AT_OPENING_MS = 250;
const WINDOW_OPENING_MS = 3000;

/** Core daemon runtime coordinating `StoreDb`, `SearchLane`, `ScopeGuard`, and provider sync. */
export class DaemonRuntime {
  readonly dataDir: string;
  readonly mode: "live" | "local-fixtures";
  readonly store: StoreDb;
  readonly searchLane: SearchLane;
  private readonly snapshotParts: SnapshotParts;
  private readonly agentCalls: LocalAgentCalls;
  readonly daemonVersion = "0.3.2";
  private readonly listeners = new Set<(revision: number) => void>();
  private windowRevision = -1;
  private lastChatNewsAtMs = Number.NEGATIVE_INFINITY;
  private windowOpenedAtMs = Number.NEGATIVE_INFINITY;
  private chatNewsTimer: ReturnType<typeof setTimeout> | undefined;
  readonly connectivity: Connectivity;
  private readonly writeback: WritebackCoordinator;
  private readonly liveSync: LiveSyncEngine | undefined;
  private readonly writers: LiveWriters | undefined;

  constructor(options: DaemonRuntimeOptions) {
    registerApps();
    this.dataDir = options.dataDir;
    this.mode = options.mode ?? (process.platform === "darwin" ? "live" : "local-fixtures");
    const dbFile = this.mode === "local-fixtures" ? "fixtures.sqlite" : "store.sqlite";
    const dbPath = NodePath.join(this.dataDir, dbFile);
    const initialAllowSend = this.mode === "live" && options.allowSend === true;
    const initialAllowWriteback = this.mode === "live" && options.allowWriteback === true;
    this.store = new StoreDb({
      dbPath,
      allowSend: initialAllowSend,
      macSecret: options.macSecret,
    });
    this.snapshotParts = new SnapshotParts(this.store.tableChanges);
    if (options.macSecret === undefined) openAgentKey(this);
    const resolvedSafety = loadSafetyPolicy(this.store.db, this.mode, {
      allowSend: initialAllowSend,
      allowWriteback: initialAllowWriteback,
    });
    this.store.setSafetyPolicy(resolvedSafety);
    if (!resolvedSafety.allowSend) holdQueuedMessages(this.store.db);
    this.connectivity = this.createConnectivity(options);
    this.writeback = new WritebackCoordinator({
      store: this.store,
      mode: this.mode,
      dataDir: this.dataDir,
      heldChatSources: () => this.liveSync?.heldChatSources() ?? new Set(),
      connectivity: this.connectivity,
      onNotify: () => this.notifyListeners(),
    });
    if (this.mode === "live") {
      const liveSync = new LiveSyncEngine({
        store: this.store,
        intervalMs: options.syncIntervalMs ?? DEFAULT_LIVE_SYNC_INTERVAL_MS,
        onChanged: () => this.notifyListeners(),
        onChatChanged: () => this.announceChatNews(),
        runOutboxTick: () => this.writeback.runOutboxTick(),
        connectivity: this.connectivity,
        isWindowOpen: options.isWindowOpen ?? (() => false),
      });
      this.liveSync = liveSync;
      this.writers = makeLiveWriters({
        store: this.store,
        dataDir: this.dataDir,
        readBack: (eventId, spans) => liveSync.calendar.readAfterWrite(eventId, spans),
        onNotify: () => this.notifyListeners(),
      });
      this.writeback.calendar = this.writers.calendar;
    } else {
      this.syncFixtures();
    }
    this.searchLane = new SearchLane(this.store, { preparesMail: this.mode === "live" });
    this.agentCalls = new LocalAgentCalls(this, this.writeback, () => this.notifyListeners());
  }

  private createConnectivity(options: DaemonRuntimeOptions): Connectivity {
    return new Connectivity({
      store: this.store,
      mode: this.mode,
      nowMs: () => this.nowMs(),
      isWindowOpen: () => options.isWindowOpen?.() === true,
      onChanged: () => this.notifyListeners(),
      onBack: () => this.catchUp(),
    });
  }

  private catchUp(): void {
    this.writeback.mail.answers.askAgain();
    this.writeback.feedback.sendInBackground();
    this.liveSync?.catchUp();
  }

  /** Begins reading live sources; call once the daemon can already answer requests. */
  startLiveSync(): void {
    if (this.liveSync === undefined) return;
    clearUpAtStart(this);
    this.notifyListeners();
    this.writeback.feedback.sendInBackground();
    if (!this.liveSync.start()) return;
    this.writers?.voice.start();
    this.writeback.mail.background?.start();
    this.connectivity.ownPresence.start();
  }

  /** Tells others that the owner is gone, which needs the accounts to be signed in. */
  async sayGoodbye(): Promise<void> {
    await this.connectivity.ownPresence.stop();
  }

  /** Ends live syncing after the source being read now, so a shutdown is not held up by the rest. */
  stopLiveSync(): void {
    this.liveSync?.stop();
    this.writers?.voice.stop();
  }

  /** Resolves once what was read is told, so that a shutdown does not lose it. */
  async finishReading(): Promise<void> {
    await finishRunningReads();
  }

  nowMs(): number {
    return this.mode === "local-fixtures" ? DEFAULT_FIXTURE_NOW_MS : Date.now();
  }

  private syncFixtures(): void {
    syncFixtureProviders(this.store, { dataDir: this.dataDir, nowMs: this.nowMs() });
  }

  subscribe(listener: (revision: number) => void): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  /** The store revision to hand to a window, remembered so that later news carries a newer one. */
  revisionForWindow(): number {
    this.windowRevision = this.store.revision;
    return this.windowRevision;
  }

  /** Tells windows at once, or together with what else arrives while many chats are read. */
  private announceChatNews(): void {
    this.raiseRevisionForNews();
    const nowMs = performance.now();
    const isOpening = nowMs - this.windowOpenedAtMs < WINDOW_OPENING_MS;
    if (this.chatNewsTimer !== undefined && !isOpening) return;
    clearTimeout(this.chatNewsTimer);
    const gapMs = isOpening ? CHAT_NEWS_GAP_AT_OPENING_MS : CHAT_NEWS_GAP_MS;
    const waitMs = Math.max(0, this.lastChatNewsAtMs + gapMs - nowMs);
    this.chatNewsTimer = setTimeout(() => this.sendRevision(), waitMs);
    this.chatNewsTimer.unref();
  }

  /** Tells windows at once, and lets the first chats that follow through without the usual gap. */
  private announceChatConnected(): void {
    this.notifyListeners();
    this.lastChatNewsAtMs = Number.NEGATIVE_INFINITY;
  }

  private forgetWaitingChatNews(): void {
    clearTimeout(this.chatNewsTimer);
    this.chatNewsTimer = undefined;
  }

  private notifyListeners(): void {
    this.writeback.mail.background?.followAccounts();
    this.raiseRevisionForNews();
    this.sendRevision();
  }

  /** News can be about something that is not in the store, such as who is there. */
  private raiseRevisionForNews(): void {
    if (this.store.revision === this.windowRevision) this.store.bumpRevision();
  }

  private sendRevision(): void {
    if (this.chatNewsTimer !== undefined) this.lastChatNewsAtMs = performance.now();
    this.forgetWaitingChatNews();
    const revision = this.revisionForWindow();
    for (const listener of this.listeners) listener(revision);
    this.liveSync?.notifiers.noteChange(this.accessRequests);
    this.writers?.voice.noteChange();
  }

  get accessRequests() {
    return this.agentCalls.accessRequests;
  }

  /** What assistants can hear about what they wrote or asked for. */
  get agentNews() {
    return this.agentCalls.news;
  }

  async dispatchUiRpc(method: string, params: Record<string, unknown>): Promise<unknown> {
    return dispatchDaemonRpc(
      {
        store: this.store,
        dataDir: this.dataDir,
        searchLane: this.searchLane,
        accessRequests: this.accessRequests,
        snapshotParts: this.snapshotParts,
        daemonVersion: this.daemonVersion,
        mode: this.mode,
        nowMs: () => this.nowMs(),
        liveSyncState: () => this.liveSync?.state(),
        isCalendarRead: (window) => this.liveSync?.calendar.hasRead(window),
        onCalendarViewed: (window) => this.liveSync?.calendar.noteViewed(window),
        onSourcesChanged: (mailStartModeChanged, disabledChatSource) => {
          if (this.liveSync === undefined) this.syncFixtures();
          else {
            void this.liveSync.requestProviderSync({ reingestMail: mailStartModeChanged });
            this.liveSync.calendar.refreshInvites();
            this.liveSync.requestChatSync(disabledChatSource);
          }
        },
        onRecheckPermissions: async () => {
          this.liveSync?.requestChatSync();
          await Promise.all([
            this.liveSync?.requestProviderSync({ reingestMail: false }),
            this.liveSync?.calendar.recheckAccess(),
          ]);
          this.store.bumpRevision();
          this.notifyListeners();
        },
        onConnectChat: (source, wantedAccountId) =>
          this.liveSync
            ?.connectChat(source, wantedAccountId)
            .finally(() => this.announceChatConnected()),
        connectivity: this.connectivity,
        feedback: this.writeback.feedback,
        mailTriage: this.writeback.mail.triage,
        quietMail: this.writeback.mail.background,
        notifier: this.liveSync?.notifiers.inbox,
        replies: this.liveSync?.notifiers.replies,
        calls: this.liveSync?.notifiers.calls,
        voice: this.writers?.voice,
        calendarWriteback: this.writers?.calendar,
        onOutboxStaged: () => this.writeback.sendQueued(),
        onSendNow: () => void this.writeback.runOutboxTick(),
        onKeptDataChanged: () => this.liveSync?.restartTrimming(),
        onMutate: () => {
          this.notifyListeners();
        },
      },
      method,
      params,
    );
  }

  /** A window connected, which can be long after the last one closed. */
  noteWindowOpened(): void {
    this.windowOpenedAtMs = performance.now();
    this.liveSync?.noteWindowOpened();
  }

  /** Resolves once an assistant can be given what is on this Mac now, or with what may be old. */
  async catchUpForReader(token: string): Promise<string | undefined> {
    return this.liveSync?.catchUpForReader({ seesCalls: this.agentCalls.seesCalls(token) });
  }

  lastRead(account: GrantableAccount): LastRead | undefined {
    if (this.mode === "local-fixtures") return { atMs: Date.now(), isWhole: true };
    return this.liveSync?.health.lastRead(account);
  }

  /** Lets a connection hand over a file to send, or says why it may not. */
  openUpload(token: string): (file: HandedFile) => OutgoingFile {
    return this.agentCalls.openUpload(token);
  }

  async dispatchLocalAgentCall(
    token: string,
    operation: string,
    params: Record<string, unknown>,
    session?: string,
  ): Promise<LocalAccessResult> {
    return this.agentCalls.run({ token, operation, params, session });
  }

  close(): void {
    this.stopLiveSync();
    this.forgetWaitingChatNews();
    this.agentCalls.dispose();
    this.writeback.dispose();
    this.writers?.stopMacApps();
    this.searchLane.close();
    this.store.close();
  }
}
