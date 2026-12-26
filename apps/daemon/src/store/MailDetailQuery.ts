// @effect-diagnostics globalDate:off
import type { DatabaseSync } from "node:sqlite";

import type { MailThreadDetail } from "@airdust/contracts";

import { readShownFolderMessage } from "../adapters/mail/mailFolderEnvelope.ts";
import { inGeneration, readCurrentGeneration } from "../adapters/mail/mailIndexGeneration.ts";
import { makeThreadAndInboxIds } from "../adapters/mail/mailSyncHelpers.ts";
import { listFileNames } from "../outbox/outgoingFiles.ts";
import { KNOWN_SENDS_AT_SQL } from "../outbox/sendGrace.ts";
import {
  HELD_BY_AIRDUST,
  LOOKING_FOR_ANSWERS,
  WAITING_FOR_NETWORK,
} from "../outbox/waitReasons.ts";
import { isWrittenByMe } from "./mailCorrespondence.ts";
import {
  type AuthoredMailMessage,
  mapLiveMessage,
  queryShownThread,
  queryThreadMessage,
  type ShownThread,
} from "./MailThreadMessages.ts";
import { queryOwnMailAddresses, resolveMailAuthor } from "./ownMail.ts";
import { parseJsonSafe, sqlAll, sqlGet } from "./queryRows.ts";

const WAITING_REASONS = new Set<string | null>([WAITING_FOR_NETWORK, LOOKING_FOR_ANSWERS]);
const SAYS_WHY = new Set(["pending_undo", "failed", "uncertain"]);

function formatOutboxStatusLabel(state: string, reason: string | null): string {
  if (state === "pending_undo" && WAITING_REASONS.has(reason)) return "Waiting to send";
  if (state === "pending_undo") return "Queued to send";
  if (state === "dispatching") return "Sending…";
  if (state === "confirmed") return "Sent";
  if (state === "failed") return "Send failed";
  if (state === "uncertain") return "Delivery unconfirmed";
  return "Not sent";
}

interface StagedReplyRow {
  readonly id: string;
  readonly account_id: string;
  readonly account_address: string;
  readonly state: string;
  readonly provider_ref: string | null;
  readonly payload_json: string;
  readonly sends_at: number | null;
}

/** Whether Mail's copy takes the place of a reply, which has to keep its buttons until it is out. */
function isShownAsSent(row: StagedReplyRow, hasCopyOf: ShownThread["hasCopyOf"]): boolean {
  if (row.state !== "confirmed" && row.state !== "dispatching") return false;
  const { messageId } = parseJsonSafe<{ readonly messageId?: string }>(row.payload_json, {});
  return hasCopyOf(messageId ?? row.provider_ref ?? "");
}

/** The replies written here, without those whose sent copy is already among the shown messages. */
function queryStagedMailReplies(
  db: DatabaseSync,
  inboxId: string,
  hasCopyOf: ShownThread["hasCopyOf"],
) {
  const stagedRows = sqlAll<StagedReplyRow>(
    db,
    `SELECT id, account_id, account_address, state, provider_ref, payload_json,
       ${KNOWN_SENDS_AT_SQL} AS sends_at FROM outbox
     WHERE kind = 'mail_reply' AND state != 'cancelled' AND payload_json LIKE ?
     ORDER BY created_at ASC`,
    `%"inboxId":"${inboxId}"%`,
  );
  const rows = stagedRows.filter((row) => !isShownAsSent(row, hasCopyOf));
  return rows.map((r) => {
    const parsed = parseJsonSafe<{
      readonly body?: string;
      readonly recipients?: string;
      readonly to?: string;
      readonly cc?: string;
      readonly bcc?: string;
      readonly subject?: string;
      readonly attachments?: unknown;
    }>(r.payload_json, {});
    const { to = parsed.recipients ?? "", cc = "", bcc = "" } = parsed;
    const acc = sqlGet<{ readonly label: string; readonly display_name: string }>(
      db,
      `SELECT label, display_name FROM accounts WHERE id = ?`,
      r.account_id,
    );
    const saysWhy = SAYS_WHY.has(r.state) || HELD_BY_AIRDUST.has(r.provider_ref);
    const author = acc?.label || acc?.display_name || r.account_address || "Me";
    return {
      id: r.id,
      author,
      time: formatOutboxStatusLabel(r.state, r.provider_ref),
      body: parsed.body || listFileNames(parsed),
      account: r.account_address,
      to,
      cc,
      bcc,
      subject: parsed.subject || undefined,
      stagedNoSend: r.state === "staged_no_send",
      outboxState: r.state,
      reason: saysWhy ? (r.provider_ref ?? undefined) : undefined,
      sendsAt: r.sends_at ?? undefined,
    };
  });
}

/** A mail thread, with whose mail each message is. */
export interface AuthoredMailThread extends MailThreadDetail {
  readonly messages: ReadonlyArray<AuthoredMailMessage>;
}

function queryFolderMessageDetail(
  db: DatabaseSync,
  inboxId: string,
  nowMs: number,
): AuthoredMailThread | undefined {
  const env = readShownFolderMessage(inboxId);
  if (env === undefined) return undefined;
  const account = sqlGet<{
    readonly address: string;
    readonly label: string;
    readonly enabled: number;
  }>(db, `SELECT address, label, enabled FROM accounts WHERE id = ?`, env.accountId);
  if (account === undefined || account.enabled !== 1) return undefined;
  const ownAddresses = queryOwnMailAddresses(db);
  const author = resolveMailAuthor(env, queryOwnMailAddresses(db, env.accountId), ownAddresses);
  const { recipients, rfcMessageId: messageId, senderEmail } = env;
  const mail = { messageId, senderEmail, author, locateFile: () => env.emlxPath };
  const message = mapLiveMessage({ db, nowMs }, env, {
    author,
    isOwn: () => isWrittenByMe(mail, recipients, ownAddresses),
    recipients,
    ownAddresses,
    withBody: true,
  });
  return {
    inboxId,
    threadId: makeThreadAndInboxIds(inGeneration(env, readCurrentGeneration({ db })), false)
      .threadId,
    handle: `airdust:mail/${inboxId}`,
    accountId: env.accountId,
    accountAddress: account.address || account.label || env.accountId,
    subject: env.subject || "(no subject)",
    messages: [message],
    messageToAnswerId: message.id,
    stagedReplies: queryStagedMailReplies(db, inboxId, () => false),
  };
}

interface InboxThreadRow {
  readonly id: string;
  readonly account_id: string;
  readonly account_label: string;
  readonly thread_id: string;
  readonly title: string;
  readonly address: string | null;
}

function queryInboxThread(db: DatabaseSync, inboxId: string): InboxThreadRow | undefined {
  return sqlGet<InboxThreadRow>(
    db,
    `SELECT i.id, i.account_id, i.account_label, i.thread_id, i.title, a.address
     FROM inbox_items i LEFT JOIN accounts a ON a.id = i.account_id
     WHERE i.id = ? AND i.kind = 'mail' AND coalesce(a.enabled, 1) = 1`,
    inboxId,
  );
}

/** Lazily loads full email thread detail from `.emlx` files on disk or Zstd `item_blobs`. */
export function queryMailThreadDetail(
  db: DatabaseSync,
  inboxId: string,
  nowMs = Date.now(),
): AuthoredMailThread | undefined {
  if (inboxId.startsWith("folder-row-")) return queryFolderMessageDetail(db, inboxId, nowMs);
  const inbox = queryInboxThread(db, inboxId);
  if (inbox === undefined) return undefined;
  const { messages, hasCopyOf, messageToAnswerId } = queryShownThread(
    { db, nowMs },
    { threadId: inbox.thread_id, accountId: inbox.account_id },
  );
  return {
    inboxId: inbox.id,
    threadId: inbox.thread_id,
    handle: `airdust:mail/${inbox.id}`,
    accountId: inbox.account_id,
    accountAddress: inbox.address ?? inbox.account_label,
    subject: inbox.title,
    messages,
    messageToAnswerId,
    stagedReplies: queryStagedMailReplies(db, inboxId, hasCopyOf),
  };
}

/** Loads one message of a thread whose body the thread left out. */
export function queryMailThreadMessage(
  db: DatabaseSync,
  inboxId: string,
  messageId: string,
  nowMs: number,
): AuthoredMailMessage | undefined {
  const inbox = queryInboxThread(db, inboxId);
  if (inbox === undefined) return undefined;
  return queryThreadMessage(
    { db, nowMs },
    { threadId: inbox.thread_id, accountId: inbox.account_id },
    messageId,
  );
}
