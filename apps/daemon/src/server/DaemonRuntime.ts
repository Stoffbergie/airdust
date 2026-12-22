// @effect-diagnostics nodeBuiltinImport:off globalDate:off globalTimers:off
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { defaultDataDir } from "@airdust/shared/dataDir";

import { syncFixtureProviders } from "../adapters/syncAllProviders.ts";
import { executeScopedLocalCall, type LocalAccessResult } from "../localAccess/ScopeGuard.ts";
import { migrateLegacyMacDataDir } from "../store/legacyMigration.ts";
import { sqlGet } from "../store/queryRows.ts";
import { loadSafetyPolicy } from "../store/SafetyPolicy.ts";
import { createScopedDb, type ScopedDb } from "../store/ScopedDb.ts";
import { SearchLane } from "../store/SearchLane.ts";
import { hashBearerToken, loadOrCreateMacSecret, StoreDb } from "../store/StoreDb.ts";
import { dispatchDaemonRpc } from "./DaemonRpcHandlers.ts";
import { LiveSyncEngine } from "./LiveSyncEngine.ts";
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
  private readonly liveSync: LiveSyncEngine | undefined;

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
        void this.liveSync?.refreshEventKit();
      },
    });
    if (this.mode === "live") {
      this.liveSync = new LiveSyncEngine({
        store: this.store,
        intervalMs: options.syncIntervalMs ?? DEFAULT_LIVE_SYNC_INTERVAL_MS,
        onChanged: () => this.notifyListeners(),
        runOutboxTick: () => this.writeback.runOutboxTick(),
      });
    } else {
      this.syncFixtures();
    }
    this.searchLane = new SearchLane(this.store);
  }

  /** Begins reading live sources; call once the daemon can already answer requests. */
  startLiveSync(): void {
    this.liveSync?.start();
  }

  /** Ends live syncing after the source being read now, so a shutdown is not held up by the rest. */
  stopLiveSync(): void {
    this.liveSync?.stop();
  }

  nowMs(): number {
    return this.mode === "local-fixtures" ? DEFAULT_FIXTURE_NOW_MS : Date.now();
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
        liveSyncState: () => this.liveSync?.state(),
        onSourcesChanged: (mailStartModeChanged) => {
          if (this.liveSync === undefined) this.syncFixtures();
          else void this.liveSync.requestProviderSync({ reingestMail: mailStartModeChanged });
        },
        onRecheckPermissions: async () => {
          await Promise.all([
            this.liveSync?.requestProviderSync({ reingestMail: false }),
            this.liveSync?.refreshEventKit(),
          ]);
          this.store.bumpRevision();
          this.notifyListeners();
        },
        onUnlockTeamsSession: () => this.liveSync?.unlockTeams(),
        onUnlockSlackSession: () => this.liveSync?.unlockSlack(),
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
    this.stopLiveSync();
    this.writeback.dispose();
    this.searchLane.close();
    this.store.close();
  }
}
