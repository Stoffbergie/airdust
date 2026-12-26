import type { StoreDb } from "./StoreDb.ts";

/** Shows a draft in the inbox, where the person approves or discards it. */
export function insertDraftInboxRow(
  store: StoreDb,
  meta: {
    readonly inboxId: string;
    readonly accountId: string;
    readonly accountAddress: string;
    readonly draftId: string;
    readonly draftRef: string;
    readonly agentClient: string;
    readonly recipientName: string;
    readonly subject: string;
    readonly body: string;
    readonly now: number;
  },
): void {
  store.db
    .prepare(
      `INSERT INTO inbox_items(
         id, account_id, account_label, source, kind, target_id, thread_id, draft_ref, agent_client,
         sender, title, snippet, time_label, group_label, arrived_at, initials, tint, state, unread, flagged
       ) VALUES (?, ?, ?, 'mail', 'agent', ?, ?, ?, ?, ?, ?, ?, 'Just now', 'Today', ?, ?, 'd', 'open', 1, 0)`,
    )
    .run(
      meta.inboxId,
      meta.accountId,
      meta.accountAddress,
      meta.draftId,
      meta.draftId,
      meta.draftRef,
      meta.agentClient,
      `Draft · ${meta.recipientName}`,
      meta.subject,
      meta.body.trim().slice(0, 140),
      meta.now,
      meta.recipientName.slice(0, 2).toUpperCase(),
    );
}
