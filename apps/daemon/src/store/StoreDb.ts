// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { DatabaseSync } from "node:sqlite";

import type { AgentKeyProblem, SafetySwitches } from "@airdust/contracts";
import { packEventRowid } from "@airdust/shared/accountKey";

import {
  type ConnectionMacRecord,
  hashBearerToken,
  type MacKeyState,
  serializeMacRecord,
} from "./connectionMac.ts";
import { heldStateSql } from "./heldState.ts";
import { KnownChatListings } from "./KnownChatListings.ts";
import { sqlAll, sqlGet } from "./queryRows.ts";
import { ALL_OFF } from "./SafetyPolicy.ts";
import { applyStoreSchema, ensureAccountPartitions } from "./schema.ts";
import { tightenSqliteFilePermissions } from "./sqliteFilePermissions.ts";
import { removeAccountRecord, upsertAccountRecord } from "./storeAccountHelper.ts";
import { StoreConnection } from "./StoreConnection.ts";
import { persistItemRow, SearchEntryWrites, type UpsertItemInput } from "./StoreFtsHelpers.ts";
import { TableChanges } from "./TableChanges.ts";

export { type ConnectionMacRecord, hashBearerToken };

/** Options for opening the single-file WAL `store.sqlite` database. */
export interface StoreDbOptions {
  readonly dbPath: string;
  readonly allowSend: boolean;
  readonly macSecret?: string | undefined;
}

/** Input record for upserting an account and creating its isolated FTS5 partitions. */
export interface UpsertAccountInput {
  readonly id: string;
  readonly source: string;
  readonly displayName: string;
  readonly label: string;
  readonly address: string;
  readonly isPersonal: boolean;
  readonly freshness: string;
  readonly enabled: boolean;
  readonly metaJson?: string | undefined;
}

const NO_MAC_KEY_MESSAGES: Record<AgentKeyProblem, string> = {
  unreadable: "Airdust cannot read its key in the Mac’s Keychain, so agents are paused.",
  missing: "Airdust’s key in the Mac’s Keychain is gone, so agents are paused.",
  conflict: "Airdust found two different keys on this Mac, so agents are paused.",
};

function computeHmac(secret: string, payload: string): string {
  return NodeCrypto.createHmac("sha256", secret).update(payload).digest("hex");
}

/** Single-file FULL WAL SQLite engine owning canonical tables, isolated FTS5 partitions, and outbox. */
export class StoreDb {
  readonly db: DatabaseSync;
  readonly dbPath: string;
  readonly tableChanges: TableChanges;
  readonly chatListings: KnownChatListings;
  private readonly searchWrites: SearchEntryWrites;
  private macKey: MacKeyState;
  private sendingStopCount = 0;
  private switches: SafetySwitches;
  private revCounter = 1;
  private inTx = false;
  private readonly seqByAccount = new Map<string, number>();

  constructor(options: StoreDbOptions) {
    this.dbPath = options.dbPath;
    this.switches = { ...ALL_OFF, allowSend: options.allowSend };
    this.macKey =
      options.macSecret === undefined ? { problem: "unreadable" } : { secret: options.macSecret };
    if (options.dbPath !== ":memory:") {
      NodeFS.mkdirSync(NodePath.dirname(options.dbPath), { recursive: true, mode: 0o700 });
      NodeFS.chmodSync(NodePath.dirname(options.dbPath), 0o700);
    }
    const connection = new StoreConnection(options.dbPath, { timeout: 10_000 });
    this.db = connection;
    this.searchWrites = new SearchEntryWrites(connection);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = FULL;
      PRAGMA journal_size_limit = 8388608;
      PRAGMA mmap_size = 0;
      PRAGMA temp_store = MEMORY;
      PRAGMA cache_size = -16000;
      PRAGMA foreign_keys = ON;
    `);
    applyStoreSchema(this.db);
    this.tableChanges = new TableChanges(connection);
    this.chatListings = new KnownChatListings(this.db);
    if (options.dbPath !== ":memory:") {
      tightenSqliteFilePermissions(options.dbPath);
    }
    this.loadAccountSequences();
    this.purgeUnsafeRowidItems();
    this.db
      .prepare(`UPDATE outbox SET state = 'uncertain', updated_at = ? WHERE state = 'dispatching'`)
      .run(Date.now());
  }

  private purgeUnsafeRowidItems(): void {
    const stmt = this.db.prepare(`SELECT id FROM items WHERE rowid > ? OR rowid < 0`);
    stmt.setReadBigInts(true);
    const unsafeRows = stmt.all(Number.MAX_SAFE_INTEGER) as Array<{ readonly id: string }>;
    for (const row of unsafeRows) {
      this.deleteItem(row.id);
    }
  }

  private loadAccountSequences(): void {
    const rows = sqlAll<{ readonly seq: number; readonly id: string }>(
      this.db,
      `SELECT seq, id FROM accounts`,
    );
    this.seqByAccount.clear();
    for (const row of rows) {
      this.seqByAccount.set(row.id, row.seq);
      ensureAccountPartitions(this.db, row.seq);
    }
  }

  /**
   * Runs `fn` atomically inside `BEGIN IMMEDIATE` (re-entrant safe). On a full disk SQLite rolls
   * back by itself.
   */
  transaction<T>(fn: () => T): T {
    if (this.inTx) {
      return fn();
    }
    this.db.exec("BEGIN IMMEDIATE");
    this.inTx = true;
    try {
      const result = fn();
      this.searchWrites.apply();
      this.db.exec("COMMIT");
      return result;
    } catch (err) {
      if (this.db.isTransaction) this.db.exec("ROLLBACK");
      this.loadAccountSequences();
      throw err;
    } finally {
      this.searchWrites.clear();
      this.inTx = false;
    }
  }

  get allowSend(): boolean {
    return this.switches.allowSend;
  }

  /** What Airdust may do outside itself right now. */
  get safety(): SafetySwitches {
    return this.switches;
  }

  /** How often sending was turned off, so that a mail on its way notices a moment without it. */
  get sendingStops(): number {
    return this.sendingStopCount;
  }

  setSafetyPolicy(switches: SafetySwitches): void {
    if (!switches.allowSend) this.sendingStopCount += 1;
    this.switches = switches;
  }

  get revision(): number {
    return this.revCounter;
  }

  bumpRevision(): number {
    this.revCounter += 1;
    return this.revCounter;
  }

  getAccountSeq(accountId: string): number | undefined {
    return this.seqByAccount.get(accountId);
  }

  listAccountSequences(): ReadonlyMap<string, number> {
    return this.seqByAccount;
  }

  setMacKey(macKey: MacKeyState): void {
    this.macKey = macKey;
  }

  /** Why agents are paused, or undefined while the key that signs their connections is there. */
  get macKeyProblem(): AgentKeyProblem | undefined {
    return "problem" in this.macKey ? this.macKey.problem : undefined;
  }

  /** Returns the key, or refuses the action that needs it. */
  requireMacSecret(): string {
    if ("problem" in this.macKey) throw new Error(NO_MAC_KEY_MESSAGES[this.macKey.problem]);
    return this.macKey.secret;
  }

  signConnectionRecord(rec: ConnectionMacRecord): string {
    return computeHmac(this.requireMacSecret(), serializeMacRecord(rec));
  }

  verifyConnectionRecord(rec: ConnectionMacRecord, mac: string): boolean {
    if ("problem" in this.macKey) return false;
    const expected = computeHmac(this.macKey.secret, serializeMacRecord(rec));
    const left = Buffer.from(expected, "hex");
    const right = Buffer.from(mac, "hex");
    return left.length === right.length && NodeCrypto.timingSafeEqual(left, right);
  }

  private allocateEventRowid(createdAtMs: number): number {
    const low = packEventRowid(createdAtMs, 0);
    const high = packEventRowid(createdAtMs, 0xfffff);
    const row = sqlGet<{ readonly maxRow: number | null }>(
      this.db,
      `SELECT MAX(rowid) AS maxRow FROM items WHERE rowid >= ? AND rowid <= ?`,
      low,
      high,
    );
    if (row?.maxRow === null || row?.maxRow === undefined) {
      return low;
    }
    if (row.maxRow >= high) {
      throw new Error(`Packed rowid tie-breaker exhausted for timestamp ${String(createdAtMs)}`);
    }
    return row.maxRow + 1;
  }

  /** Removes an account that never had anything in it, together with its search tables. */
  removeEmptyAccount(accountId: string): void {
    removeAccountRecord(this.db, this.seqByAccount, accountId);
  }

  upsertAccount(input: UpsertAccountInput): number {
    return upsertAccountRecord(this.db, this.seqByAccount, input);
  }

  upsertItem(input: UpsertItemInput): number {
    const seq = this.seqByAccount.get(input.accountId);
    if (seq === undefined) {
      throw new Error(`Account must be registered before upserting items: ${input.accountId}`);
    }
    return this.transaction(() => {
      const existing = sqlGet<{ readonly rowid: number }>(
        this.db,
        `SELECT rowid FROM items WHERE id = ?`,
        input.id,
      );
      const rowid = existing?.rowid ?? this.allocateEventRowid(input.createdAt);
      persistItemRow(this.db, rowid, input);
      this.searchWrites.index({
        seq,
        rowid,
        subject: input.subject,
        senderName: input.senderName,
        senderEmail: input.senderEmail,
        bodyText: input.bodyText,
        isUpdate: existing !== undefined,
      });
      return rowid;
    });
  }

  /** Transactionally purges an item, its blobs, containers, attachments, and FTS5 entries. */
  deleteItem(itemId: string): boolean {
    return this.transaction(() => {
      const lookup = this.db.prepare(`SELECT rowid, account_id FROM items WHERE id = ?`);
      lookup.setReadBigInts(true);
      const existing = lookup.get(itemId) as
        | { readonly rowid: number | bigint; readonly account_id: string }
        | undefined;
      if (existing === undefined) return false;
      const seq = this.seqByAccount.get(existing.account_id);
      if (seq !== undefined) this.searchWrites.remove(seq, existing.rowid);
      for (const [sql, param] of [
        [`DELETE FROM item_blobs WHERE item_rowid = ?`, existing.rowid],
        [`DELETE FROM item_containers WHERE item_id = ?`, itemId],
        [`DELETE FROM attachments WHERE item_id = ?`, itemId],
        [`DELETE FROM items WHERE id = ?`, itemId],
      ] as const) {
        const stmt = this.db.prepare(sql);
        stmt.setReadBigInts(true);
        stmt.run(param);
      }
      return true;
    });
  }

  stageOutboxAction(options: {
    readonly opId: string;
    readonly accountId: string;
    readonly accountAddress: string;
    readonly kind: string;
    readonly summary: string;
    readonly payload: unknown;
    readonly forceNoSend?: boolean | undefined;
  }): { readonly id: string; readonly state: "staged_no_send" | "pending_undo" } {
    const id = `outbox-${options.opId}`;
    const state =
      this.allowSend && options.forceNoSend !== true ? "pending_undo" : "staged_no_send";
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO outbox(id, op_id, account_id, account_address, kind, summary, payload_json, state, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(op_id) DO NOTHING`,
      )
      .run(
        id,
        options.opId,
        options.accountId,
        options.accountAddress,
        options.kind,
        options.summary,
        JSON.stringify(options.payload),
        state,
        now,
        now,
      );
    this.bumpRevision();
    return { id, state };
  }

  cancelOutboxEntry(id: string): boolean {
    const result = this.db
      .prepare(
        `UPDATE outbox SET state = ${heldStateSql("cancelled")}, updated_at = ?
         WHERE id = ? AND state IN ('pending_undo', 'staged_no_send')`,
      )
      .run(Date.now(), id);
    if (result.changes > 0) {
      this.bumpRevision();
      return true;
    }
    return false;
  }

  close(): void {
    this.sendingStopCount += 1;
    this.db.close();
  }
}
