import { buildSenderVisual } from "@airdust/shared/senderVisual";

import { sqlGet } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";

/** One synced Teams or Slack conversation ready to be stored as a `containers` row. */
export interface SyncedChatContainer {
  readonly accountId: string;
  readonly source: "teams" | "slack";
  readonly kind: "channel" | "dm";
  readonly externalId: string;
  readonly workspaceName: string;
  readonly name: string;
  readonly topic: string;
  readonly memberCount: number;
  readonly identity: { readonly subjectId: string; readonly kind: string; readonly value: string };
}

/** Builds the local id of a Teams or Slack conversation. */
export function buildChatContainerId(accountId: string, externalId: string): string {
  return `${accountId}:${externalId}`;
}

/** Stores the person behind a DM as its only one, also when they were stored under another id. */
function upsertDmIdentity(store: StoreDb, conv: SyncedChatContainer, containerId: string): void {
  const visual = buildSenderVisual(conv.name);
  store.db
    .prepare(
      `DELETE FROM identity_endpoints WHERE account_id = ? AND dm_id = ? AND subject_id != ?`,
    )
    .run(conv.accountId, containerId, conv.identity.subjectId);
  store.db
    .prepare(
      `INSERT INTO identity_endpoints(
         account_id, source, subject_id, kind, value_norm, display_name,
         initials, tint, presence, dm_id
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'unknown', ?)
       ON CONFLICT(account_id, source, subject_id) DO UPDATE SET
         value_norm = excluded.value_norm,
         display_name = excluded.display_name,
         initials = excluded.initials,
         tint = excluded.tint,
         dm_id = excluded.dm_id`,
    )
    .run(
      conv.accountId,
      conv.source,
      conv.identity.subjectId,
      conv.identity.kind,
      conv.identity.value,
      conv.name,
      visual.initials,
      visual.tint,
      containerId,
    );
}

function hasSameFields(store: StoreDb, conv: SyncedChatContainer, id: string): boolean {
  const row = sqlGet<Record<string, string | number | null>>(
    store.db,
    `SELECT c.kind, c.workspace_name, c.name, c.topic, c.member_count, e.value_norm AS person
     FROM containers c
     LEFT JOIN identity_endpoints e ON e.dm_id = c.id AND e.account_id = c.account_id
     WHERE c.id = ?`,
    id,
  );
  return (
    row !== undefined &&
    row["kind"] === conv.kind &&
    row["workspace_name"] === conv.workspaceName &&
    row["name"] === conv.name &&
    row["topic"] === conv.topic &&
    row["member_count"] === conv.memberCount &&
    (row["person"] === null || row["person"] === conv.identity.value)
  );
}

/** Stores a conversation and the person behind a DM, and returns whether anything changed. */
export function upsertChatContainer(store: StoreDb, conv: SyncedChatContainer): boolean {
  const containerId = buildChatContainerId(conv.accountId, conv.externalId);
  if (hasSameFields(store, conv, containerId)) return false;
  store.db
    .prepare(
      `INSERT INTO containers(
         id, account_id, source, kind, external_id, workspace_name, name, topic,
         member_count
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         kind = excluded.kind,
         workspace_name = excluded.workspace_name,
         name = excluded.name,
         topic = excluded.topic,
         member_count = excluded.member_count`,
    )
    .run(
      containerId,
      conv.accountId,
      conv.source,
      conv.kind,
      conv.externalId,
      conv.workspaceName,
      conv.name,
      conv.topic,
      conv.memberCount,
    );
  if (conv.kind === "dm") upsertDmIdentity(store, conv, containerId);
  return true;
}

/** Changes only the name of a stored conversation, and returns whether it was another one. */
export function renameChatContainer(store: StoreDb, conv: SyncedChatContainer): boolean {
  const containerId = buildChatContainerId(conv.accountId, conv.externalId);
  const result = store.db
    .prepare(`UPDATE containers SET name = ? WHERE id = ? AND name != ?`)
    .run(conv.name, containerId, conv.name);
  if (Number(result.changes) === 0) return false;
  if (conv.kind === "dm") upsertDmIdentity(store, conv, containerId);
  return true;
}

/** Reads the name a conversation was last shown under. */
export function readStoredChatName(store: StoreDb, containerId: string): string | undefined {
  return sqlGet<{ readonly name: string }>(
    store.db,
    `SELECT name FROM containers WHERE id = ?`,
    containerId,
  )?.name;
}

/** Shows a conversation the provider lists again, and returns whether it was hidden. */
export function showListedChatContainer(store: StoreDb, containerId: string): boolean {
  const result = store.db
    .prepare(`UPDATE containers SET is_included = 1 WHERE id = ? AND is_included = 0`)
    .run(containerId);
  return Number(result.changes) > 0;
}

/** Hides conversations the person has left, and returns whether any were showing. */
export function hideLeftChatContainers(
  store: StoreDb,
  accountId: string,
  listedExternalIds: ReadonlyArray<string>,
): boolean {
  const result = store.db
    .prepare(
      `UPDATE containers SET is_included = 0
       WHERE account_id = ? AND is_included = 1
         AND external_id NOT IN (SELECT value FROM json_each(?))`,
    )
    .run(accountId, JSON.stringify(listedExternalIds));
  return Number(result.changes) > 0;
}
