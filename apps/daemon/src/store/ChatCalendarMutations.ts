// @effect-diagnostics nodeBuiltinImport:off globalDate:off cryptoRandomUUID:off
import * as NodeCrypto from "node:crypto";

import { parseJsonSafe, sqlGet } from "./queryRows.ts";
import type { StoreDb } from "./StoreDb.ts";

export {
  deleteLocalCalendarEvent,
  setCalendarRsvp,
  upsertLocalCalendarEvent,
} from "./CalendarMutations.ts";

function persistChatAttachments(
  store: StoreDb,
  options: {
    readonly names: ReadonlyArray<string> | undefined;
    readonly accountId: string;
    readonly source: string;
    readonly itemId: string;
    readonly threadId: string;
    readonly channelId: string;
    readonly now: number;
  },
): void {
  if (options.names === undefined || options.names.length === 0) {
    return;
  }
  const insAtt = store.db.prepare(
    `INSERT INTO attachments(id, account_id, source, item_id, thread_id, container_id, filename, mime_type, size_bytes, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'application/octet-stream', 4096, ?)`,
  );
  for (const name of options.names) {
    insAtt.run(
      `att-${NodeCrypto.randomUUID().slice(0, 8)}`,
      options.accountId,
      options.source,
      options.itemId,
      options.threadId,
      options.channelId,
      name,
      options.now,
    );
  }
}

/** How the person's own messages look in this account, once one was downloaded. */
function readOwnSenderLook(store: StoreDb, accountId: string) {
  return sqlGet<{
    readonly sender_name: string;
    readonly sender_initials: string;
    readonly sender_tint: string;
  }>(
    store.db,
    `SELECT sender_name, sender_initials, sender_tint FROM items
     WHERE account_id = ? AND (flags_mask & 8) != 0 AND id NOT LIKE 'msg-local-%'
     ORDER BY created_at DESC LIMIT 1`,
    accountId,
  );
}

function persistStagedChatItem(
  store: StoreDb,
  meta: {
    readonly itemId: string;
    readonly accountId: string;
    readonly source: string;
    readonly channelId: string;
    readonly channelName: string;
    readonly parentId?: string | undefined;
    readonly body: string;
    readonly senderAddress: string;
    readonly willSend: boolean;
    readonly now: number;
  },
): void {
  const threadId = meta.parentId ?? meta.channelId;
  const self = readOwnSenderLook(store, meta.accountId);
  store.upsertItem({
    id: meta.itemId,
    accountId: meta.accountId,
    source: meta.source,
    kind: meta.parentId !== undefined ? "chat_reply" : "chat",
    threadId,
    containerId: meta.channelId,
    parentItemId: meta.parentId,
    externalId: meta.itemId,
    globalKey: meta.itemId,
    senderSubjectId: "self-local",
    senderName: self?.sender_name ?? "You",
    senderEmail: meta.senderAddress,
    senderInitials: self?.sender_initials ?? "YO",
    senderTint: self?.sender_tint ?? "e",
    createdAt: meta.now,
    subject: meta.channelName,
    snippet: meta.body,
    bodyText: meta.body,
    flagsMask: meta.willSend ? 8 : 8 | 64,
    bodyState: 1,
    richIr: { text: meta.body },
  });
}

function assertChatParentOwned(
  store: StoreDb,
  channelId: string,
  accountId: string,
  parentId?: string,
): void {
  if (parentId === undefined) return;
  const parent = sqlGet<{ readonly container_id: string | null; readonly account_id: string }>(
    store.db,
    `SELECT container_id, account_id FROM items WHERE id = ?`,
    parentId,
  );
  if (
    parent === undefined ||
    parent.container_id !== channelId ||
    parent.account_id !== accountId
  ) {
    throw new Error("Thread parent does not belong to the selected channel and account");
  }
}

function loadChatContainer(store: StoreDb, channelId: string) {
  const ch = sqlGet<{
    readonly account_id: string;
    readonly source: string;
    readonly name: string;
    readonly address: string | null;
  }>(
    store.db,
    `SELECT c.account_id, c.source, c.name, a.address
     FROM containers c
     LEFT JOIN accounts a ON a.id = c.account_id
     WHERE c.id = ?`,
    channelId,
  );
  if (ch === undefined) {
    throw new Error(`Unknown chat channel: ${channelId}`);
  }
  return ch;
}

/** Stages a chat message or thread reply atomically with parent ownership validation. */
export function stageChatMessage(
  store: StoreDb,
  options: {
    readonly channelId: string;
    readonly parentId?: string | undefined;
    readonly body: string;
    readonly attachmentNames?: ReadonlyArray<string> | undefined;
  },
): { readonly itemId: string; readonly outboxId: string; readonly state: string } {
  const ch = loadChatContainer(store, options.channelId);
  assertChatParentOwned(store, options.channelId, ch.account_id, options.parentId);
  const now = Date.now();
  const itemId = `msg-local-${NodeCrypto.randomUUID().slice(0, 8)}`;
  const threadId = options.parentId ?? options.channelId;
  const hasAttachments =
    options.attachmentNames !== undefined &&
    options.attachmentNames.some((name) => name.trim().length > 0);
  const senderAddress = ch.address ?? ch.name;

  return store.transaction(() => {
    persistStagedChatItem(store, {
      itemId,
      accountId: ch.account_id,
      source: ch.source,
      channelId: options.channelId,
      channelName: ch.name,
      parentId: options.parentId,
      body: options.body,
      senderAddress,
      willSend: store.allowSend && !hasAttachments,
      now,
    });
    persistChatAttachments(store, {
      names: options.attachmentNames,
      accountId: ch.account_id,
      source: ch.source,
      itemId,
      threadId,
      channelId: options.channelId,
      now,
    });
    const staged = store.stageOutboxAction({
      opId: itemId,
      accountId: ch.account_id,
      accountAddress: senderAddress,
      kind: options.parentId !== undefined ? "chat_thread_reply" : "chat_message",
      summary: `Post to ${ch.name}`,
      payload: { itemId, ...options },
      forceNoSend: hasAttachments,
    });
    return { itemId, outboxId: staged.id, state: staged.state };
  });
}

/** Takes back a chat message that was not delivered, and returns what was written. */
export function cancelStagedChatMessage(
  store: StoreDb,
  options: { readonly outboxId: string },
): {
  readonly cancelled: boolean;
  readonly body?: string | undefined;
} {
  return store.transaction(() => {
    const outbox = sqlGet<{ readonly payload_json: string; readonly kind: string }>(
      store.db,
      `SELECT payload_json, kind FROM outbox WHERE id = ?`,
      options.outboxId,
    );
    if (
      outbox === undefined ||
      (outbox.kind !== "chat_message" && outbox.kind !== "chat_thread_reply")
    ) {
      return { cancelled: false };
    }
    const cancelled = store.db
      .prepare(
        `UPDATE outbox SET state = 'cancelled', updated_at = ?
         WHERE id = ? AND state IN ('pending_undo', 'staged_no_send', 'failed', 'uncertain')`,
      )
      .run(Date.now(), options.outboxId);
    if (Number(cancelled.changes) === 0) return { cancelled: false };
    store.bumpRevision();
    const payload = parseJsonSafe<Record<string, unknown>>(outbox.payload_json, {});
    const body = typeof payload["body"] === "string" ? payload["body"] : undefined;
    const itemId = typeof payload["itemId"] === "string" ? payload["itemId"] : "";
    if (!itemId.startsWith("msg-local-")) {
      return { cancelled: true, body };
    }
    if (store.deleteItem(itemId)) store.bumpRevision();
    return { cancelled: true, body };
  });
}

/** Toggles an emoji reaction locally on a chat message. */
export function toggleChatReaction(
  store: StoreDb,
  options: { readonly itemId: string; readonly emoji: string },
): void {
  const row = sqlGet<{ readonly reactions_json: string }>(
    store.db,
    `SELECT reactions_json FROM items WHERE id = ?`,
    options.itemId,
  );
  if (row === undefined) {
    return;
  }
  const reactions = parseJsonSafe<
    Array<{ readonly emoji: string; readonly count: number; readonly meReacted: boolean }>
  >(row.reactions_json, []);
  const idx = reactions.findIndex((r) => r.emoji === options.emoji);
  const existing = idx >= 0 ? reactions[idx] : undefined;
  if (existing !== undefined) {
    if (existing.meReacted && existing.count <= 1) {
      reactions.splice(idx, 1);
    } else if (existing.meReacted) {
      reactions[idx] = { emoji: existing.emoji, count: existing.count - 1, meReacted: false };
    } else {
      reactions[idx] = { emoji: existing.emoji, count: existing.count + 1, meReacted: true };
    }
  } else {
    reactions.push({ emoji: options.emoji, count: 1, meReacted: true });
  }
  store.db
    .prepare(`UPDATE items SET reactions_json = ? WHERE id = ?`)
    .run(JSON.stringify(reactions), options.itemId);
  store.bumpRevision();
}
