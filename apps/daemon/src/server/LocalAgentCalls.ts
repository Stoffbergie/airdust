// @effect-diagnostics globalTimers:off
import { executeScopedLocalCall, type LocalAccessResult } from "../localAccess/ScopeGuard.ts";
import { sqlGet } from "../store/queryRows.ts";
import { createScopedDb, type ScopedDb } from "../store/ScopedDb.ts";
import { hashBearerToken, type StoreDb } from "../store/StoreDb.ts";

const USE_NOTICE_DELAY_MS = 1_000;

function resolveScopedDb(store: StoreDb, rawToken: string): ScopedDb | undefined {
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
    store.db,
    `SELECT id, token_hash, account_ids_json, groups_json, send_policy, revoked, auth_generation, mac
     FROM connections WHERE token_hash = ?`,
    tokenHash,
  );
  if (row === undefined || row.revoked === 1) {
    return undefined;
  }
  const valid = store.verifyConnectionRecord(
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
  return createScopedDb(store, {
    connectionId: row.id,
    allowedAccountIds: JSON.parse(row.account_ids_json) as Array<string>,
    groups: JSON.parse(row.groups_json) as Array<string>,
  });
}

/** Answers token-holding assistants and tells the app, at most once a second, that they were active. */
export class LocalAgentCalls {
  private readonly store: StoreDb;
  private readonly onUsed: () => void;
  private noticeTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(store: StoreDb, onUsed: () => void) {
    this.store = store;
    this.onUsed = onUsed;
  }

  run(call: {
    readonly token: string;
    readonly operation: string;
    readonly params: Record<string, unknown>;
  }): LocalAccessResult {
    const revisionBefore = this.store.revision;
    const outcome = executeScopedLocalCall({
      ...call,
      resolveScope: (token) => resolveScopedDb(this.store, token),
    });
    if (this.store.revision !== revisionBefore) {
      this.scheduleNotice();
    }
    return outcome;
  }

  dispose(): void {
    clearTimeout(this.noticeTimer);
  }

  private scheduleNotice(): void {
    if (this.noticeTimer !== undefined) {
      return;
    }
    this.noticeTimer = setTimeout(() => {
      this.noticeTimer = undefined;
      this.onUsed();
    }, USE_NOTICE_DELAY_MS);
    this.noticeTimer.unref();
  }
}
