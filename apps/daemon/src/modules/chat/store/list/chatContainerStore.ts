import type { ChatSourceId } from "@airdust/contracts";
import { buildSenderVisual } from "@airdust/shared/people/senderVisual";

import { sqlAll, sqlGet } from "../../../../store/queryRows.ts";
import type { StoreDb } from "../../../../store/StoreDb.ts";
import {
  forgetChatChoices,
  SWITCHED_OFF_CHATS_SQL,
} from "../../../accounts/store/SourceSwitches.ts";

/** One synced Teams or Slack conversation ready to be stored as a `containers` row. */
export interface SyncedChatContainer {
  readonly accountId: string;
  readonly source: ChatSourceId;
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
         kind = excluded.kind,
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
    `SELECT c.kind, c.workspace_name, c.name, c.topic, c.member_count, e.value_norm AS person,
       e.kind AS person_kind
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
    (conv.kind !== "dm" ||
      (row["person"] === conv.identity.value && row["person_kind"] === conv.identity.kind))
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

/**
 * Shows a conversation the provider lists again, unless it is switched off in Settings. Returns
 * whether it was hidden.
 */
export function showListedChatContainer(store: StoreDb, containerId: string): boolean {
  const result = store.db
    .prepare(
      `UPDATE containers SET is_included = 1
       WHERE id = ? AND is_included = 0 AND id NOT IN (${SWITCHED_OFF_CHATS_SQL})`,
    )
    .run(containerId);
  return Number(result.changes) > 0;
}

/** Whether a conversation is still switched on in Settings. */
export function isChatContainerIncluded(store: StoreDb, containerId: string): boolean {
  return (
    sqlGet<{ readonly is_included: number }>(
      store.db,
      `SELECT is_included FROM containers WHERE id = ?`,
      containerId,
    )?.is_included === 1
  );
}

/** Whether both the account and conversation are still switched on in Settings. */
export function isChatContainerActive(
  store: StoreDb,
  accountId: string,
  containerId: string,
): boolean {
  return (
    sqlGet<{ readonly ok: number }>(
      store.db,
      `SELECT 1 AS ok FROM containers c JOIN accounts a ON a.id = c.account_id
       WHERE c.id = ? AND c.account_id = ? AND c.is_included = 1 AND a.enabled = 1`,
      containerId,
      accountId,
    )?.ok === 1
  );
}

/** Drops conversations that failed last pass or are switched off in Settings. */
export function filterEligibleChats<
  T extends { readonly container: { readonly accountId: string; readonly externalId: string } },
>(
  store: StoreDb,
  accountId: string,
  conversations: ReadonlyArray<T>,
  failedLastPass: Set<string>,
): Array<T> {
  const excluded = new Set(
    sqlAll<{ readonly id: string }>(
      store.db,
      `SELECT id FROM containers WHERE account_id = ? AND is_included = 0`,
      accountId,
    ).map((row) => row.id),
  );
  return conversations.filter((listed) => {
    const id = buildChatContainerId(listed.container.accountId, listed.container.externalId);
    return !failedLastPass.delete(id) && !excluded.has(id);
  });
}

/**
 * Hides conversations the person has left, and returns whether any were showing. One of WhatsApp
 * can be back with the next message or once it is unlocked, so whether it is off is remembered.
 */
export function hideLeftChatContainers(
  store: StoreDb,
  accountId: string,
  listedExternalIds: ReadonlyArray<string>,
): boolean {
  const jsonIds = JSON.stringify(listedExternalIds);
  const left = sqlAll<{ readonly id: string; readonly source: string }>(
    store.db,
    `SELECT id, source FROM containers
     WHERE account_id = ? AND external_id NOT IN (SELECT value FROM json_each(?))`,
    accountId,
    jsonIds,
  );
  const leftIds = left.map(({ id }) => id);
  const forgot = forgetChatChoices(
    store,
    left.filter(({ source }) => source !== "whatsapp").map(({ id }) => id),
  );
  store.chatListings.forget(leftIds);
  const result = store.db
    .prepare(
      `UPDATE containers SET is_included = 0
       WHERE account_id = ? AND is_included = 1
         AND external_id NOT IN (SELECT value FROM json_each(?))`,
    )
    .run(accountId, jsonIds);
  return forgot || Number(result.changes) > 0;
}
