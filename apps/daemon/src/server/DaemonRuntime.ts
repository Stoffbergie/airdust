// @effect-diagnostics nodeBuiltinImport:off globalDate:off globalTimers:off
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { defaultDataDir } from "@airdust/shared/dataDir";

import {
  lockAllChatSessions,
  syncLiveEventKitAsync,
  syncUnlockedChatProviders,
  unlockAndSyncSlack,
  unlockAndSyncTeams,
} from "../adapters/chatSyncCoordinator.ts";
import { runProviderSyncPass } from "../adapters/syncAllProviders.ts";
import { executeScopedLocalCall, type LocalAccessResult } from "../localAccess/ScopeGuard.ts";
import { migrateLegacyMacDataDir } from "../store/legacyMigration.ts";
import { sqlGet } from "../store/queryRows.ts";
import { loadSafetyPolicy } from "../store/SafetyPolicy.ts";
import { createScopedDb, type ScopedDb } from "../store/ScopedDb.ts";
import { SearchLane } from "../store/SearchLane.ts";
import { hashBearerToken, loadOrCreateMacSecret, StoreDb } from "../store/StoreDb.ts";
import { dispatchDaemonRpc } from "./DaemonRpcHandlers.ts";
import { WritebackCoordinator } from "./WritebackCoordinator.ts";

/** Options for bootstrapping the local `airdustd` runtime. */
export interface DaemonRuntimeOptions {
  readonly dataDir?: string | undefined;
  readonly mode?: "live" | "local-fixtures" | undefined;
  readonly allowSend?: boolean | undefined;
  readonly allowWriteback?: boolean | undefined;
  readonly macSecret?: string | undefined;
  readonly syncIntervalMs?: number | undefined;
}

const DEFAULT_FIXTURE_NOW_MS = Date.UTC(2026, 11, 8, 9, 45);
const DEFAULT_LIVE_SYNC_INTERVAL_MS = 15_000;
const DEFAULT_LIVE_CHAT_SYNC_INTERVAL_MS = 60_000;

/** Core daemon runtime coordinating `StoreDb`, `SearchLane`, `ScopeGuard`, and provider sync. */
export class DaemonRuntime {
  readonly dataDir: string;
  readonly mode: "live" | "local-fixtures";
  readonly store: StoreDb;
  readonly searchLane: SearchLane;
  readonly daemonVersion = "0.2.2";
  private readonly listeners = new Set<(revision: number) => void>();
  private windowRevision = -1;
  private readonly writeback: WritebackCoordinator;
  private syncTimer: ReturnType<typeof setInterval> | undefined;
  private eventKitInFlight = false;
  private chatSyncInFlight = false;
  private lastChatSyncAtMs = 0;
  private lastEventKitStatus: "unknown" | "granted" | "denied" = "unknown";
  private closed = false;

  constructor(options: DaemonRuntimeOptions = {}) {
    this.dataDir = defaultDataDir({
      platform: process.platform,
      homeDir: NodeOS.homedir(),
      override: options.dataDir,
    });
    migrateLegacyMacDataDir(this.dataDir, options.dataDir);
    NodeFS.mkdirSync(this.dataDir, { recursive: true, mode: 0o700 });
    NodeFS.chmodSync(this.dataDir, 0o700);
    this.mode = options.mode ?? (process.platform === "darwin" ? "live" : "local-fixtures");
    const dbFile = this.mode === "local-fixtures" ? "fixtures.sqlite" : "store.sqlite";
    const dbPath = NodePath.join(this.dataDir, dbFile);
    const initialAllowSend = this.mode === "live" && options.allowSend === true;
    const initialAllowWriteback = this.mode === "live" && options.allowWriteback === true;
    this.store = new StoreDb({
      dbPath,
      allowSend: initialAllowSend,
      allowWriteback: initialAllowWriteback,
      macSecret: options.macSecret ?? loadOrCreateMacSecret(this.dataDir, this.mode),
    });
    const resolvedSafety = loadSafetyPolicy(this.store.db, this.mode, {
      allowSend: initialAllowSend,
      allowWriteback: initialAllowWriteback,
    });
    this.store.setSafetyPolicy(resolvedSafety);
    if (!resolvedSafety.allowSend) {
      this.store.db
        .prepare(
          `UPDATE outbox SET state = 'staged_no_send', updated_at = ? WHERE state = 'pending_undo'`,
        )
        .run(Date.now());
    }
    this.writeback = new WritebackCoordinator({
      store: this.store,
      mode: this.mode,
      dataDir: this.dataDir,
      onNotify: () => this.notifyListeners(),
      onRefreshEventKit: () => {
        void this.refreshLiveEventKit();
      },
    });
    this.syncAllSources();
    if (this.mode === "live") {
      void this.refreshLiveEventKit();
    }
    this.searchLane = new SearchLane(this.store);
    const intervalMs =
      options.syncIntervalMs ?? (this.mode === "live" ? DEFAULT_LIVE_SYNC_INTERVAL_MS : 0);
    if (intervalMs > 0) {
      this.startSyncLoop(intervalMs);
    }
  }

  nowMs(): number {
    return this.mode === "local-fixtures" ? DEFAULT_FIXTURE_NOW_MS : Date.now();
  }

  private async refreshLiveEventKit(): Promise<void> {
    if (this.closed || this.mode !== "live" || this.eventKitInFlight) {
      return;
    }
    this.eventKitInFlight = true;
    try {
      const outcome = await syncLiveEventKitAsync(this.store);
      if (outcome.status === "granted" || outcome.status === "denied") {
        this.lastEventKitStatus = outcome.status;
      }
      if (outcome.changed && !this.closed) {
        this.notifyListeners();
      }
    } catch {
      void 0;
    } finally {
      this.eventKitInFlight = false;
    }
  }

  private async refreshLiveChat(): Promise<void> {
    if (this.closed || this.mode !== "live" || this.chatSyncInFlight) {
      return;
    }
    const now = Date.now();
    if (now - this.lastChatSyncAtMs < DEFAULT_LIVE_CHAT_SYNC_INTERVAL_MS) {
      return;
    }
    this.chatSyncInFlight = true;
    this.lastChatSyncAtMs = now;
    try {
      const changed = await syncUnlockedChatProviders(this.store);
      if (changed && !this.closed) {
        this.notifyListeners();
      }
    } catch {
      void 0;
    } finally {
      this.chatSyncInFlight = false;
    }
  }

  private startSyncLoop(intervalMs: number): void {
    this.syncTimer = setInterval(() => {
      const before = this.store.revision;
      try {
        this.syncAllSources();
      } catch {
        return;
      }
      if (this.store.revision !== before) {
        this.notifyListeners();
      }
      void this.refreshLiveEventKit();
      void this.refreshLiveChat();
      void this.writeback.runOutboxTick();
    }, intervalMs);
    this.syncTimer.unref();
  }

  private resolveScopedDbForToken(rawToken: string): ScopedDb | undefined {
    if (rawToken.length === 0) {
      return undefined;
    }
    const tokenHash = hashBearerToken(rawToken);
    const row = sqlGet<{
      readonly id: string;
      readonly token_hash: string;
      readonly account_ids_json: string;
      readonly groups_json: string;
      readonly send_policy: string;
      readonly revoked: number;
      readonly auth_generation: number;
      readonly mac: string;
    }>(
      this.store.db,
      `SELECT id, token_hash, account_ids_json, groups_json, send_policy, revoked, auth_generation, mac
       FROM connections WHERE token_hash = ?`,
      tokenHash,
    );
    if (row === undefined || row.revoked === 1) {
      return undefined;
    }
    const valid = this.store.verifyConnectionRecord(
      {
        id: row.id,
        tokenHash: row.token_hash,
        accountIdsJson: row.account_ids_json,
        groupsJson: row.groups_json,
        sendPolicy: row.send_policy,
        revoked: row.revoked,
        authGeneration: row.auth_generation,
      },
      row.mac,
    );
    if (!valid) {
      return undefined;
    }
    return createScopedDb(this.store, {
      connectionId: row.id,
      allowedAccountIds: JSON.parse(row.account_ids_json) as Array<string>,
      groups: JSON.parse(row.groups_json) as Array<string>,
      sendPolicy: row.send_policy,
      authGeneration: row.auth_generation,
    });
  }

  syncAllSources(forceMail = false): void {
    runProviderSyncPass(this.store, {
      mode: this.mode,
      dataDir: this.dataDir,
      nowMs: this.nowMs(),
      forceMail,
    });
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

  private notifyListeners(): void {
    if (this.store.revision === this.windowRevision) this.store.bumpRevision();
    const revision = this.revisionForWindow();
    for (const listener of this.listeners) listener(revision);
  }

  async dispatchUiRpc(method: string, params: Record<string, unknown>): Promise<unknown> {
    return dispatchDaemonRpc(
      {
        store: this.store,
        searchLane: this.searchLane,
        daemonVersion: this.daemonVersion,
        mode: this.mode,
        nowMs: () => this.nowMs(),
        lastEventKitStatus: () => this.lastEventKitStatus,
        onSourcesChanged: () => {
          this.syncAllSources(true);
          if (this.mode === "live") {
            void this.refreshLiveEventKit();
          }
        },
        onRecheckPermissions: async () => {
          this.syncAllSources();
          if (this.mode === "live") {
            await this.refreshLiveEventKit();
          }
          this.store.bumpRevision();
          this.notifyListeners();
        },
        onUnlockTeamsSession: async () => {
          const res = await unlockAndSyncTeams(this.store);
          if (res.ok) this.notifyListeners();
          return res;
        },
        onUnlockSlackSession: async () => {
          const res = await unlockAndSyncSlack(this.store);
          if (res.ok) this.notifyListeners();
          return res;
        },
        onMailWriteback: (inboxId, action) => this.writeback.triggerMailWriteback(inboxId, action),
        onCancelMailWriteback: (inboxId) => this.writeback.cancelPendingMailWriteback(inboxId),
        resolveCalendarEventId: (eventId) => this.writeback.resolveCalendarEventId(eventId),
        onCalendarUpsertWriteback: (eventId, isNew) =>
          this.writeback.runCalendarUpsert(eventId, isNew),
        onCalendarDeleteWriteback: (eventId, providerEventId) =>
          this.writeback.runCalendarDelete(eventId, providerEventId),
        onOutboxStaged: () => this.writeback.scheduleOutboxSweep(),
        onMutate: () => {
          this.notifyListeners();
        },
      },
      method,
      params,
    );
  }

  dispatchLocalAgentCall(
    token: string,
    operation: string,
    params: Record<string, unknown>,
  ): LocalAccessResult {
    return executeScopedLocalCall({
      token,
      operation,
      params,
      resolveScope: (tok) => this.resolveScopedDbForToken(tok),
    });
  }

  close(): void {
    this.closed = true;
    if (this.syncTimer !== undefined) {
      clearInterval(this.syncTimer);
      this.syncTimer = undefined;
    }
    this.writeback.dispose();
    lockAllChatSessions();
    this.searchLane.close();
    this.store.close();
  }
}
