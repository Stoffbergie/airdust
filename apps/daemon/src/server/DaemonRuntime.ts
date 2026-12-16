// @effect-diagnostics nodeBuiltinImport:off globalDate:off globalTimers:off
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { defaultDataDir } from "@airdust/shared/dataDir";

import { runProviderSyncPass } from "../adapters/syncAllProviders.ts";
import { syncLiveEventKitAsync } from "../adapters/syncLiveProviders.ts";
import { executeScopedLocalCall, type LocalAccessResult } from "../localAccess/ScopeGuard.ts";
import { hashBearerToken, loadOrCreateMacSecret } from "../store/connectionMac.ts";
import { sqlGet } from "../store/queryRows.ts";
import { createScopedDb, type ScopedDb } from "../store/ScopedDb.ts";
import { SearchLane } from "../store/SearchLane.ts";
import { StoreDb } from "../store/StoreDb.ts";
import { dispatchDaemonRpc } from "./DaemonRpcHandlers.ts";

/** Options for bootstrapping the local `airdustd` runtime. */
export interface DaemonRuntimeOptions {
  readonly dataDir?: string | undefined;
  readonly mode?: "live" | "local-fixtures" | undefined;
  readonly allowSend?: boolean | undefined;
  readonly macSecret?: string | undefined;
  readonly syncIntervalMs?: number | undefined;
}

const DEFAULT_FIXTURE_NOW_MS = Date.UTC(2026, 11, 8, 9, 45);
const DEFAULT_LIVE_SYNC_INTERVAL_MS = 15_000;
const LEGACY_STATE_FILES = [
  "store.sqlite",
  "store.sqlite-wal",
  "store.sqlite-shm",
  "fixtures.sqlite",
  "fixtures.sqlite-wal",
  "fixtures.sqlite-shm",
  "mac.key",
] as const;

function migrateLegacyMacDataDir(targetDir: string, explicitOverride: string | undefined): void {
  if (
    process.platform !== "darwin" ||
    (explicitOverride !== undefined && explicitOverride.trim().length > 0)
  ) {
    return;
  }
  const legacyDir = NodePath.join(NodeOS.homedir(), ".airdust-dev");
  if (legacyDir === targetDir || !NodeFS.existsSync(legacyDir)) {
    return;
  }
  const targetHasState = LEGACY_STATE_FILES.some((name) =>
    NodeFS.existsSync(NodePath.join(targetDir, name)),
  );
  if (targetHasState) {
    return;
  }
  for (const name of LEGACY_STATE_FILES) {
    const src = NodePath.join(legacyDir, name);
    const dst = NodePath.join(targetDir, name);
    if (NodeFS.existsSync(src) && !NodeFS.existsSync(dst)) {
      NodeFS.copyFileSync(src, dst);
      NodeFS.chmodSync(dst, 0o600);
    }
  }
}

/** Core daemon runtime coordinating `StoreDb`, `SearchLane`, `ScopeGuard`, and provider sync. */
export class DaemonRuntime {
  readonly dataDir: string;
  readonly mode: "live" | "local-fixtures";
  readonly store: StoreDb;
  readonly searchLane: SearchLane;
  readonly daemonVersion = "0.2.0";
  private readonly listeners = new Set<(revision: number) => void>();
  private syncTimer: ReturnType<typeof setInterval> | undefined;
  private eventKitInFlight = false;
  private closed = false;

  constructor(options: DaemonRuntimeOptions = {}) {
    this.dataDir = defaultDataDir({
      platform: process.platform,
      homeDir: NodeOS.homedir(),
      override: options.dataDir,
    });
    NodeFS.mkdirSync(this.dataDir, { recursive: true, mode: 0o700 });
    NodeFS.chmodSync(this.dataDir, 0o700);
    migrateLegacyMacDataDir(this.dataDir, options.dataDir);
    this.mode = options.mode ?? (process.platform === "darwin" ? "live" : "local-fixtures");
    const dbFile = this.mode === "local-fixtures" ? "fixtures.sqlite" : "store.sqlite";
    const dbPath = NodePath.join(this.dataDir, dbFile);
    this.store = new StoreDb({
      dbPath,
      allowSend: options.allowSend ?? false,
      macSecret: options.macSecret ?? loadOrCreateMacSecret(this.dataDir, this.mode),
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
      const changed = await syncLiveEventKitAsync(this.store);
      if (changed && !this.closed) {
        this.notifyListeners();
      }
    } catch {
      void 0;
    } finally {
      this.eventKitInFlight = false;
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

  syncAllSources(): void {
    runProviderSyncPass(this.store, {
      mode: this.mode,
      dataDir: this.dataDir,
      nowMs: this.nowMs(),
    });
  }

  subscribe(listener: (revision: number) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notifyListeners(): void {
    const rev = this.store.revision;
    for (const listener of this.listeners) {
      listener(rev);
    }
  }

  async dispatchUiRpc(method: string, params: Record<string, unknown>): Promise<unknown> {
    return dispatchDaemonRpc(
      {
        store: this.store,
        searchLane: this.searchLane,
        daemonVersion: this.daemonVersion,
        mode: this.mode,
        nowMs: () => this.nowMs(),
        onSourcesChanged: () => {
          this.syncAllSources();
          if (this.mode === "live") {
            void this.refreshLiveEventKit();
          }
        },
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
    this.searchLane.close();
    this.store.close();
  }
}
