import type { ChatSourceId } from "@airdust/contracts";

import type { StoreDb } from "../../../store/StoreDb.ts";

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
    /** Whether the person does not see it yet. */
    readonly isHeld?: boolean | undefined;
    /** Whether it adds an event to a calendar. */
    readonly isEvent?: boolean | undefined;
    /** The conversation of a draft for a chat. */
    readonly chat?: { readonly id: string; readonly source: ChatSourceId } | undefined;
  },
): void {
  const place = meta.isEvent === true ? "calendar" : "mail";
  store.db
    .prepare(
      `INSERT INTO inbox_items(
         id, account_id, account_label, source, kind, target_id, thread_id, channel_id,
         draft_ref, agent_client, sender, title, snippet, time_label, group_label, arrived_at, initials, tint, state, unread, flagged
       ) VALUES (?, ?, ?, ?, 'agent', ?, ?, ?, ?, ?, ?, ?, ?, 'Just now', 'Today', ?, ?, 'd', ?, 1, 0)`,
    )
    .run(
      meta.inboxId,
      meta.accountId,
      meta.accountAddress,
      meta.chat?.source ?? place,
      meta.draftId,
      meta.draftId,
      meta.chat?.id ?? null,
      meta.draftRef,
      meta.agentClient,
      `Draft · ${meta.recipientName}`,
      meta.subject,
      meta.body.trim().slice(0, 140),
      meta.now,
      meta.recipientName.slice(0, 2).toUpperCase(),
      meta.isHeld === true ? "held" : "open",
    );
}
