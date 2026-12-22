import type { StoreDb } from "../store/StoreDb.ts";
import { buildSenderVisual } from "./teams/teamsParser.ts";

/** One synced Teams or Slack conversation ready to be stored as a `containers` row. */
export interface SyncedChatContainer {
  readonly accountId: string;
  readonly source: "teams" | "slack";
  readonly kind: "channel" | "dm";
  readonly externalId: string;
  readonly workspaceName: string;
  readonly name: string;
  readonly topic: string;
  readonly unreadCount: number;
  readonly memberCount: number;
  readonly metaJson: string;
  readonly identity: { readonly subjectId: string; readonly kind: string; readonly value: string };
}

/** Builds the local id of a Teams or Slack conversation. */
export function buildChatContainerId(accountId: string, externalId: string): string {
  return `${accountId}:${externalId}`;
}

function upsertDmIdentity(store: StoreDb, conv: SyncedChatContainer, containerId: string): void {
  const visual = buildSenderVisual(conv.name);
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

/** Stores a conversation, and for a DM the person or group behind it, and returns its id. */
export function upsertChatContainer(store: StoreDb, conv: SyncedChatContainer): string {
  const containerId = buildChatContainerId(conv.accountId, conv.externalId);
  store.db
    .prepare(
      `INSERT INTO containers(
         id, account_id, source, kind, external_id, workspace_name, name, topic,
         unread_count, member_count, is_included, meta_json
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
       ON CONFLICT(id) DO UPDATE SET
         kind = excluded.kind,
         workspace_name = excluded.workspace_name,
         name = excluded.name,
         topic = excluded.topic,
         unread_count = excluded.unread_count,
         member_count = excluded.member_count,
         meta_json = excluded.meta_json`,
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
      conv.unreadCount,
      conv.memberCount,
      conv.metaJson,
    );
  if (conv.kind === "dm") upsertDmIdentity(store, conv, containerId);
  return containerId;
}
