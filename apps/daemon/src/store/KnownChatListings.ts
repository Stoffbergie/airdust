import type { DatabaseSync } from "node:sqlite";

import { sqlAll } from "./queryRows.ts";

const CONVERSATION_ID_SQL: ReadonlyArray<readonly [table: string, id: (row: string) => string]> = [
  ["containers", (row) => `${row}.id`],
  ["items", (row) => `${row}.container_id`],
  ["identity_endpoints", (row) => `${row}.dm_id`],
  ["inbox_items", (row) => `IIF(${row}.id LIKE 'chat-inbox:%', substr(${row}.id, 12), NULL)`],
];

/**
 * Remembers what Teams and Slack last listed for each conversation, until anything about that
 * conversation changes in the store, however it is written. Listing the same again then does
 * nothing, so it can be skipped. The changes live in this connection, the only one that writes.
 */
export class KnownChatListings {
  private readonly db: DatabaseSync;
  private readonly known = new Map<string, string>();

  constructor(db: DatabaseSync) {
    this.db = db;
    db.exec(`CREATE TEMP TABLE changed_chats(id TEXT PRIMARY KEY) WITHOUT ROWID`);
    for (const [table, idOf] of CONVERSATION_ID_SQL) {
      for (const [change, row] of [
        ["INSERT", "NEW"],
        ["UPDATE", "NEW"],
        ["DELETE", "OLD"],
      ] as const) {
        const id = idOf(row);
        db.exec(`CREATE TEMP TRIGGER note_chat_${change}_${table} AFTER ${change} ON main.${table}
          WHEN ${id} IS NOT NULL
          BEGIN INSERT INTO changed_chats SELECT ${id}
            WHERE NOT EXISTS (SELECT 1 FROM changed_chats WHERE id = ${id}); END`);
      }
    }
  }

  /** Forgets the conversations that something was stored about since the last time. */
  forgetChanged(): void {
    const changed = sqlAll<{ readonly id: string }>(this.db, `SELECT id FROM changed_chats`);
    if (changed.length === 0) return;
    for (const { id } of changed) this.known.delete(id);
    this.db.exec(`DELETE FROM changed_chats`);
  }

  /** Forgets specific conversations, even when their container row did not change. */
  forget(containerIds: ReadonlyArray<string>): void {
    for (const id of containerIds) this.known.delete(id);
  }

  forgetAll(): void {
    this.known.clear();
  }

  /**
   * Whether nothing was stored about a conversation since it was listed. Call `forgetChanged`
   * first.
   */
  isUntouched(containerId: string): boolean {
    return this.known.has(containerId);
  }

  isKnown(containerId: string, listed: object): boolean {
    return this.known.get(containerId) === JSON.stringify(listed);
  }

  remember(containerId: string, listed: object): void {
    this.known.set(containerId, JSON.stringify(listed));
  }
}
