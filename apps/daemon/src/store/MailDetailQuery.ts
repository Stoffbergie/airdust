// @effect-diagnostics globalDate:off
import type { DatabaseSync } from "node:sqlite";

import type { MailThreadDetail } from "@airdust/contracts";
import { formatMailAddresses } from "@airdust/shared/mailAddresses";

import { readShownFolderMessage } from "../adapters/mail/mailFolderEnvelope.ts";
import { inGeneration, readCurrentGeneration } from "../adapters/mail/mailIndexGeneration.ts";
import { makeThreadAndInboxIds } from "../adapters/mail/mailSyncHelpers.ts";
import { bareMessageId } from "../adapters/mail/storedMailFiles.ts";
import { listFileNames } from "../outbox/outgoingFiles.ts";
import { KNOWN_SENDS_AT_SQL } from "../outbox/sendGrace.ts";
import {
  LOOKING_FOR_ANSWERS,
  readUnsentReason,
  WAITING_FOR_NETWORK,
} from "../outbox/waitReasons.ts";
import { isWrittenByMe } from "./mailCorrespondence.ts";
import { createMailLinker } from "./mailLink.ts";
import {
  type AuthoredMailMessage,
  mapLiveMessage,
  queryShownThread,
  queryThreadMessages,
  type ShownThread,
} from "./MailThreadMessages.ts";
import { queryOwnMailAddresses, resolveMailAuthor } from "./ownMail.ts";
import { readOwnPictureUrl } from "./personPictures.ts";
import { parseJsonSafe, sqlAll, sqlGet } from "./queryRows.ts";

const WAITING_REASONS = new Set<string | null>([WAITING_FOR_NETWORK, LOOKING_FOR_ANSWERS]);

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
  readonly kind: string;
  readonly account_id: string;
  readonly account_address: string;
  readonly state: string;
  readonly provider_ref: string | null;
  readonly payload_json: string;
  readonly sends_at: number | null;
}

interface ParsedStagedReplyPayload {
  readonly body?: string;
  readonly recipients?: string;
  readonly to?: string;
  readonly cc?: string;
  readonly bcc?: string;
  readonly subject?: string;
  readonly attachments?: unknown;
  readonly bodyParagraphsJson?: string;
  readonly closingText?: string;
  readonly toJson?: string;
  readonly ccJson?: string;
  readonly attachmentsJson?: string;
  readonly mayHaveBeenSent?: number | boolean;
  readonly sentByAgent?: number;
  readonly draftId?: string;
}

function readDraftAddressList(json: string | undefined): string {
  const entries = parseJsonSafe<Array<{ readonly name?: string; readonly email?: string }>>(
    json,
    [],
  );
  return formatMailAddresses(
    entries
      .map(({ name, email }) => ({ name: name?.trim() ?? "", address: email?.trim() ?? "" }))
      .filter(({ address }) => address !== ""),
  );
}

function readStagedReplyBody(kind: string, parsed: ParsedStagedReplyPayload): string {
  if (kind !== "agent_draft_approve") return parsed.body || listFileNames(parsed);
  const paragraphs = parseJsonSafe<Array<string>>(parsed.bodyParagraphsJson, []);
  const closing = parsed.closingText ?? "";
  const text = [...paragraphs, ...(closing !== "" ? [closing] : [])].join("\n\n");
  if (text !== "") return text;
  const files = parseJsonSafe<Array<{ readonly name?: string }>>(parsed.attachmentsJson, []);
  return files
    .map(({ name }) => name ?? "")
    .filter((name) => name !== "")
    .join(", ");
}

function readStagedReplyRecipients(kind: string, parsed: ParsedStagedReplyPayload) {
  if (kind !== "agent_draft_approve") {
    return {
      to: parsed.to ?? parsed.recipients ?? "",
      cc: parsed.cc ?? "",
      bcc: parsed.bcc ?? "",
    };
  }
  return {
    to: readDraftAddressList(parsed.toJson),
    cc: readDraftAddressList(parsed.ccJson),
    bcc: "",
  };
}

/** Whether Mail's copy takes the place of a reply, which has to keep its buttons until it is out. */
function isShownAsSent(row: StagedReplyRow, hasCopyOf: ShownThread["hasCopyOf"]): boolean {
  if (row.state !== "confirmed" && row.state !== "dispatching") return false;
  const { messageId } = parseJsonSafe<{ readonly messageId?: string }>(row.payload_json, {});
  return hasCopyOf(messageId ?? row.provider_ref ?? "");
}

/** The name of the connection that sends a reply by itself, or nothing when a person sends it. */
function readSendingAgent(
  db: DatabaseSync,
  { sentByAgent, draftId = "" }: ParsedStagedReplyPayload,
): string | undefined {
  if (sentByAgent !== 1) return undefined;
  return sqlGet<{ readonly agent_name: string }>(
    db,
    `SELECT agent_name FROM drafts WHERE id = ?`,
    draftId,
  )?.agent_name;
}

function mapStagedReplyRow(db: DatabaseSync, r: StagedReplyRow) {
  const parsed = parseJsonSafe<ParsedStagedReplyPayload>(r.payload_json, {});
  const { to, cc, bcc } = readStagedReplyRecipients(r.kind, parsed);
  const acc = sqlGet<{ readonly label: string; readonly display_name: string }>(
    db,
    `SELECT label, display_name FROM accounts WHERE id = ?`,
    r.account_id,
  );
  const author = acc?.label || acc?.display_name || r.account_address || "Me";
  return {
    id: r.id,
    author,
    avatarUrl: readOwnPictureUrl(db, r.account_address),
    time: formatOutboxStatusLabel(r.state, r.provider_ref),
    body: readStagedReplyBody(r.kind, parsed),
    account: r.account_address,
    to,
    cc,
    bcc,
    subject: parsed.subject || undefined,
    stagedNoSend: r.state === "staged_no_send",
    outboxState: r.state,
    reason: readUnsentReason(r),
    sendsAt: r.sends_at ?? undefined,
    mayHaveBeenSent:
      parsed.mayHaveBeenSent === 1 || parsed.mayHaveBeenSent === true ? true : undefined,
    sentBy: readSendingAgent(db, parsed),
  };
}

/** The replies written here, without those whose sent copy is already among the shown messages. */
function queryStagedMailReplies(
  db: DatabaseSync,
  target: {
    readonly inboxId: string;
    readonly threadId: string;
    readonly accountId: string;
  },
  hasCopyOf: ShownThread["hasCopyOf"],
) {
  const stagedRows = sqlAll<StagedReplyRow>(
    db,
    `SELECT id, kind, account_id, account_address, state, provider_ref, payload_json,
       ${KNOWN_SENDS_AT_SQL} AS sends_at FROM outbox
     WHERE state != 'cancelled' AND (
       (kind = 'mail_reply' AND payload_json LIKE ?)
       OR (kind = 'agent_draft_approve'
           AND json_extract(payload_json, '$.kind') = 'mail'
           AND account_id = ?
           AND (
             json_extract(payload_json, '$.threadId') = ?
             OR (
               json_extract(payload_json, '$.threadId') IS NULL
               AND EXISTS (
                 SELECT 1 FROM drafts d
                 LEFT JOIN inbox_items di ON di.id = d.inbox_id
                 WHERE d.id = json_extract(outbox.payload_json, '$.draftId')
                   AND coalesce(json_extract(d.reply_json, '$.threadId'), di.thread_id) = ?
               )
             )
           ))
     )
     ORDER BY created_at ASC`,
    `%"inboxId":"${target.inboxId}"%`,
    target.accountId,
    target.threadId,
    target.threadId,
  );
  return stagedRows
    .filter((row) => !isShownAsSent(row, hasCopyOf))
    .map((r) => mapStagedReplyRow(db, r));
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
  const { accountId, recipients, rfcMessageId: messageId, senderEmail, dateReceivedMs } = env;
  const mail = { messageId, senderEmail, author, locateFile: () => env.emlxPath };
  const message = mapLiveMessage({ db, nowMs }, env, {
    author,
    isOwn: (_isShown, resolved) => isWrittenByMe(mail, resolved ?? recipients, ownAddresses),
    recipients,
    ownAddresses,
    withBody: true,
  });
  const linkTo = createMailLinker(db, [
    { accountId, messageId, senderEmail, createdAt: dateReceivedMs },
  ]);
  const { threadId } = makeThreadAndInboxIds(
    inGeneration(env, readCurrentGeneration({ db })),
    false,
  );
  return {
    inboxId,
    threadId,
    handle: `airdust:mail/${inboxId}`,
    accountId: env.accountId,
    accountAddress: account.address || account.label || env.accountId,
    subject: env.subject || "(no subject)",
    messages: [{ ...message, link: linkTo(messageId) }],
    messageToAnswerId: message.id,
    stagedReplies: queryStagedMailReplies(
      db,
      { inboxId, threadId, accountId: env.accountId },
      (id) => bareMessageId(id) !== "" && bareMessageId(id) === bareMessageId(env.rfcMessageId),
    ),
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
    stagedReplies: queryStagedMailReplies(
      db,
      { inboxId, threadId: inbox.thread_id, accountId: inbox.account_id },
      hasCopyOf,
    ),
  };
}

/** Loads messages of a thread whose bodies the thread left out. */
export function queryMailThreadMessages(
  db: DatabaseSync,
  inboxId: string,
  messageIds: ReadonlySet<string>,
  nowMs: number,
): Array<AuthoredMailMessage> {
  const inbox = queryInboxThread(db, inboxId);
  if (inbox === undefined) return [];
  return queryThreadMessages(
    { db, nowMs },
    { threadId: inbox.thread_id, accountId: inbox.account_id },
    messageIds,
  );
}
