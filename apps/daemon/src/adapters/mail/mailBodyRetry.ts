import { sqlAll } from "../../store/queryRows.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import { readEmlxFile } from "./emlxParser.ts";
import { htmlToParagraphs } from "./htmlText.ts";
import { readMailFolderEnvelopeById } from "./mailFolderEnvelope.ts";

interface MissingBodyItemRow {
  readonly id: string;
  readonly account_id: string;
  readonly thread_id: string;
  readonly container_id: string;
  readonly external_id: string;
  readonly global_key: string | null;
  readonly sender_subject_id: string;
  readonly sender_name: string;
  readonly sender_email: string;
  readonly sender_initials: string;
  readonly sender_tint: string;
  readonly sender_avatar_url: string | null;
  readonly created_at: number;
  readonly subject: string;
  readonly snippet: string;
  readonly flags_mask: number;
}

const MISSING_BODY_RETRY_INTERVAL_MS = 60_000;
const MISSING_BODY_BATCH_SIZE = 25;
const lastBodyRetryByStore = new WeakMap<StoreDb, number>();
const nextBodyOffsetByStore = new WeakMap<StoreDb, number>();

function resolveEmlxBodyText(emlxPath: string, fallback: string): string {
  const parsed = readEmlxFile(emlxPath);
  if (parsed === undefined) return fallback;
  if (parsed.textBody.length > 0) return parsed.textBody;
  if (parsed.htmlBody.length > 0) {
    return htmlToParagraphs(parsed.htmlBody).join("\n\n") || fallback;
  }
  return fallback;
}

function applyHydratedMailBody(store: StoreDb, row: MissingBodyItemRow, emlxPath: string): void {
  const containers = sqlAll<{ readonly container_id: string }>(
    store.db,
    `SELECT container_id FROM item_containers WHERE item_id = ?`,
    row.id,
  ).map((c) => c.container_id);
  store.upsertItem({
    id: row.id,
    accountId: row.account_id,
    source: "mail",
    kind: "mail",
    threadId: row.thread_id,
    containerId: row.container_id,
    externalId: row.external_id,
    globalKey: row.global_key ?? row.id,
    senderSubjectId: row.sender_subject_id,
    senderName: row.sender_name,
    senderEmail: row.sender_email,
    senderInitials: row.sender_initials,
    senderTint: row.sender_tint,
    senderAvatarUrl: row.sender_avatar_url ?? undefined,
    createdAt: row.created_at,
    subject: row.subject,
    snippet: row.snippet,
    bodyText: resolveEmlxBodyText(emlxPath, row.snippet),
    flagsMask: row.flags_mask,
    bodyState: 0,
    bodyRef: emlxPath,
    containerIds: containers.length > 0 ? containers : [row.container_id],
  });
}

/** Periodically checks whether previously undownloaded live `.emlx` files have appeared on disk. */
export function retryMissingMailBodies(store: StoreDb, nowMs: number, mailRoot?: string): number {
  const prev = lastBodyRetryByStore.get(store) ?? 0;
  if (nowMs - prev < MISSING_BODY_RETRY_INTERVAL_MS) return 0;
  lastBodyRetryByStore.set(store, nowMs);
  const offset = nextBodyOffsetByStore.get(store) ?? 0;
  const missing = sqlAll<MissingBodyItemRow>(
    store.db,
    `SELECT id, account_id, thread_id, container_id, external_id, global_key,
            sender_subject_id, sender_name, sender_email, sender_initials, sender_tint,
            sender_avatar_url, created_at, subject, snippet, flags_mask
     FROM items
     WHERE source = 'mail' AND kind = 'mail' AND body_ref IS NULL AND body_state = 1
     ORDER BY created_at DESC
     LIMIT ? OFFSET ?`,
    MISSING_BODY_BATCH_SIZE,
    offset,
  );
  if (missing.length === 0) {
    nextBodyOffsetByStore.set(store, 0);
    return 0;
  }
  const resolved: Array<{ readonly row: MissingBodyItemRow; readonly emlxPath: string }> = [];
  for (const row of missing) {
    if (!/^\d+$/.test(row.external_id)) continue;
    const env = readMailFolderEnvelopeById(Number(row.external_id), mailRoot);
    if (env?.emlxPath !== undefined && env.accountId === row.account_id) {
      resolved.push({ row, emlxPath: env.emlxPath });
    }
  }
  nextBodyOffsetByStore.set(
    store,
    missing.length < MISSING_BODY_BATCH_SIZE ? 0 : offset + (missing.length - resolved.length),
  );
  if (resolved.length === 0) return 0;
  store.transaction(() => {
    for (const item of resolved) applyHydratedMailBody(store, item.row, item.emlxPath);
  });
  store.bumpRevision();
  return resolved.length;
}
