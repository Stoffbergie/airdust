// @effect-diagnostics globalDate:off globalTimers:off
import {
  type ChatUnlockRpcResult,
  lockAllChatSessions,
  syncLiveEventKitAsync,
  syncUnlockedChatProviders,
  unlockAndSyncSlack,
  unlockAndSyncTeams,
} from "../adapters/chatSyncCoordinator.ts";
import { probeFullDiskAccess } from "../adapters/permissionsProbe.ts";
import { runLiveSyncPass } from "../adapters/syncAllProviders.ts";
import { SyncHealth } from "../adapters/SyncHealth.ts";
import { hasFinishedFirstSync, markFirstSyncFinished } from "../store/FirstSyncState.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import type { LiveSyncState } from "../store/WorkspaceSnapshotQuery.ts";

const FIRST_SYNC_DELAY_MS = 3000;
const CHAT_SYNC_INTERVAL_MS = 60_000;

interface LiveSyncEngineOptions {
  readonly store: StoreDb;
  readonly intervalMs: number;
  readonly onChanged: () => void;
  readonly runOutboxTick: () => Promise<void>;
}

/** Keeps the store in step with local macOS sources while the daemon keeps answering requests. */
export class LiveSyncEngine {
  private readonly options: LiveSyncEngineOptions;
  private readonly health = new SyncHealth();
  private notifiedProblems = "";
  private firstSyncTimer: ReturnType<typeof setTimeout> | undefined;
  private syncTimer: ReturnType<typeof setInterval> | undefined;
  private providerSyncInFlight = false;
  private providerSyncRequested = false;
  private mailReingestRequested = false;
  private eventKitInFlight = false;
  private chatSyncInFlight = false;
  private lastChatSyncAtMs = 0;
  private eventKitStatus: LiveSyncState["eventKitStatus"] = "unknown";
  private fullDiskAccess = probeFullDiskAccess("live");
  private firstSyncDone: boolean;
  private stopped = false;

  constructor(options: LiveSyncEngineOptions) {
    this.options = options;
    this.firstSyncDone = hasFinishedFirstSync(options.store);
  }

  /** Starts syncing shortly after launch, leaving the window time to load what is stored already. */
  start(): void {
    if (this.options.intervalMs <= 0) return;
    this.firstSyncTimer = setTimeout(() => this.tick(), FIRST_SYNC_DELAY_MS);
    this.syncTimer = setInterval(() => this.tick(), this.options.intervalMs);
    this.syncTimer.unref();
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.firstSyncTimer);
    clearInterval(this.syncTimer);
    lockAllChatSessions();
  }

  state(): LiveSyncState {
    return {
      eventKitStatus: this.eventKitStatus,
      firstSyncPending: this.options.intervalMs > 0 && !this.firstSyncDone,
      failingSources: this.health.failingLabels(),
    };
  }

  /** Runs a provider pass now, or once more after the pass that is already running. */
  requestProviderSync(options: { readonly reingestMail: boolean }): void {
    this.mailReingestRequested ||= options.reingestMail;
    this.providerSyncRequested = true;
    if (!this.providerSyncInFlight) void this.runRequestedProviderSyncs();
  }

  async refreshEventKit(): Promise<void> {
    if (this.stopped || this.eventKitInFlight) return;
    this.eventKitInFlight = true;
    try {
      const outcome = await syncLiveEventKitAsync(this.options.store);
      if (outcome.status === "unavailable") {
        this.health.recordFailure("calendar", "The calendar helper gave no usable answer");
      } else {
        this.eventKitStatus = outcome.status;
        this.health.recordSuccess("calendar");
      }
      if (outcome.changed && !this.stopped) this.options.onChanged();
    } catch (err) {
      this.health.recordFailure("calendar", err);
    } finally {
      this.eventKitInFlight = false;
      this.notifyWhenProblemsChange();
    }
  }

  async unlockTeams(): Promise<ChatUnlockRpcResult> {
    const result = await unlockAndSyncTeams(this.options.store);
    if (result.ok) this.options.onChanged();
    return result;
  }

  async unlockSlack(): Promise<ChatUnlockRpcResult> {
    const result = await unlockAndSyncSlack(this.options.store);
    if (result.ok) this.options.onChanged();
    return result;
  }

  private tick(): void {
    this.requestProviderSync({ reingestMail: false });
    void this.refreshEventKit();
    void this.refreshChat();
    void this.options.runOutboxTick();
  }

  private async runRequestedProviderSyncs(): Promise<void> {
    this.providerSyncInFlight = true;
    while (this.providerSyncRequested && !this.stopped) {
      const reingestMail = this.mailReingestRequested;
      this.providerSyncRequested = false;
      this.mailReingestRequested = false;
      await this.runProviderSync(reingestMail);
    }
    this.providerSyncInFlight = false;
  }

  /** Shows each source as it arrives on the first pass, and all changes together on later ones. */
  private async runProviderSync(reingestMail: boolean): Promise<void> {
    const { store, onChanged } = this.options;
    let notifiedRevision = store.revision;
    const notifyWhenStoreChanged = () => {
      if (store.revision === notifiedRevision || this.stopped) return;
      notifiedRevision = store.revision;
      onChanged();
    };
    this.fullDiskAccess = probeFullDiskAccess("live");
    await runLiveSyncPass(store, {
      nowMs: Date.now(),
      health: this.health,
      canReadProtectedSources: this.fullDiskAccess !== "denied",
      reingestMail,
      shouldStop: () => this.stopped,
      onProviderSynced: () => {
        if (!this.firstSyncDone) notifyWhenStoreChanged();
      },
    });
    notifyWhenStoreChanged();
    this.notifyWhenProblemsChange();
    if (this.firstSyncDone || this.stopped) return;
    this.firstSyncDone = true;
    markFirstSyncFinished(store, Date.now());
    onChanged();
  }

  /** Reaches the window when access is lost or a source starts failing, which changes no data. */
  private notifyWhenProblemsChange(): void {
    const problems = [this.fullDiskAccess, this.eventKitStatus, ...this.health.failingLabels()];
    const summary = problems.join(" ");
    if (summary === this.notifiedProblems || this.stopped) return;
    this.notifiedProblems = summary;
    this.options.onChanged();
  }

  private async refreshChat(): Promise<void> {
    const now = Date.now();
    if (this.chatSyncInFlight || now - this.lastChatSyncAtMs < CHAT_SYNC_INTERVAL_MS) return;
    this.chatSyncInFlight = true;
    this.lastChatSyncAtMs = now;
    try {
      const changed = await syncUnlockedChatProviders(this.options.store);
      this.health.recordSuccess("chat");
      if (changed && !this.stopped) this.options.onChanged();
    } catch (err) {
      this.health.recordFailure("chat", err);
    } finally {
      this.chatSyncInFlight = false;
    }
  }
}
