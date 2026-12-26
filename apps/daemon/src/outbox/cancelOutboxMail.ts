import { parseMailAddresses } from "@airdust/shared/mailAddresses";
import { findShownMessage } from "@airdust/shared/mailMessageId";
import { labelRecipients } from "@airdust/shared/mailRecipients";

import { reopenUnsentDraft } from "../store/draftApprovals.ts";
import { setInboxItemState } from "../store/InboxMutations.ts";
import { queryMailThreadDetail } from "../store/MailDetailQuery.ts";
import { parseJsonSafe, sqlGet } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { parseOutgoingFiles } from "./outgoingFiles.ts";
import { queryReplyTargets } from "./replyContext.ts";
import { readWritten } from "./writtenContent.ts";

/** What the payload of a mail says at `key`, or nothing when it is no text. */
function readText(payload: Record<string, unknown>, key: string): string {
  return typeof payload[key] === "string" ? payload[key] : "";
}

function readSigned(payload: Record<string, unknown>) {
  return payload["withSignature"] === false ? { withSignature: false } : {};
}

function findCurrentTargets(store: StoreDb, payload: Record<string, unknown>) {
  const detail = queryMailThreadDetail(store.db, readText(payload, "inboxId"));
  if (detail === undefined) return undefined;
  const wantedId = readText(payload, "answeredItemId") || detail.messageToAnswerId || "";
  const answered = findShownMessage(detail.messages, wantedId);
  return answered && queryReplyTargets(store, answered, detail.subject);
}

function matchesCurrentTargets(
  store: StoreDb,
  payload: Record<string, unknown>,
  replyMode: string,
): boolean {
  if (replyMode !== "all" && replyMode !== "single") return false;
  if (readText(payload, "bcc").length > 0) return false;
  if (typeof payload["to"] !== "string") return true;
  const targets = findCurrentTargets(store, payload);
  if (targets === undefined) return false;
  const expectedTo = replyMode === "single" ? targets.reply : targets.replyAllTo;
  const expectedCc = replyMode === "single" ? "" : targets.replyAllCc;
  const subjectMatches =
    typeof payload["subject"] !== "string" || payload["subject"] === targets.subject;
  return payload["to"] === expectedTo && readText(payload, "cc") === expectedCc && subjectMatches;
}

function describeReply(store: StoreDb, payload: Record<string, unknown>) {
  const text = (key: string) => readText(payload, key);
  const { addresses, invalid } = parseMailAddresses(text("recipients"));
  const legacyMode = addresses.length + invalid.length > 1 ? "all" : "single";
  const savedMode = text("replyMode") || legacyMode;
  const to = typeof payload["to"] === "string" ? payload["to"] : text("recipients");
  const { cc, bcc } = { cc: text("cc"), bcc: text("bcc") };
  const replyMode = matchesCurrentTargets(store, payload, savedMode) ? savedMode : "chosen";
  return {
    kind: "reply",
    id: text("sendId") || undefined,
    inboxId: text("inboxId"),
    text: text("body"),
    written: readWritten(payload["written"]),
    replyMode,
    people: replyMode === "chosen" ? { to, cc, bcc, subject: text("subject") } : undefined,
    recipients: labelRecipients({ to, cc, bcc }),
    attachments: parseOutgoingFiles(payload["attachments"]),
    answeredItemId: text("answeredItemId") || undefined,
    ...readSigned(payload),
  };
}

/** Describes a mail outbox row the way the composer needs it to edit the mail again. */
export function describeMail(
  store: StoreDb,
  entry: {
    readonly id: string;
    readonly kind: string;
    readonly payload: Record<string, unknown>;
    readonly mayHaveBeenSent?: boolean;
  },
) {
  const { id, kind, payload, mayHaveBeenSent = false } = entry;
  const held = mayHaveBeenSent ? { mayHaveBeenSent } : {};
  const text = (key: string) => readText(payload, key);
  if (kind === "mail_reply") return { ...describeReply(store, payload), outboxIds: [id], ...held };
  if (kind !== "mail_new") return undefined;
  return {
    kind: "new",
    id: text("sendId") || id,
    accountId: text("accountId"),
    to: text("to"),
    cc: text("cc"),
    bcc: text("bcc"),
    subject: text("subject"),
    body: text("body"),
    written: readWritten(payload["written"]),
    attachments: parseOutgoingFiles(payload["attachments"]),
    missingFiles: payload["attachmentNames"] ?? [],
    original: parseOutgoingFiles([payload["original"]])[0],
    ...readSigned(payload),
    ...held,
  };
}

/**
 * Cancels a queued message and returns what was written, so it can be edited again. A mail that may
 * have been sent before is held again instead. The mail of a draft returns nothing, because the
 * draft waits in the inbox again.
 */
export function cancelOutboxMail(store: StoreDb, outboxId: string) {
  return store.transaction(() => cancelMail(store, outboxId));
}

function cancelMail(store: StoreDb, outboxId: string) {
  const cancelled = store.cancelOutboxEntry(outboxId);
  const row = sqlGet<{
    readonly state: string;
    readonly kind: string;
    readonly payload_json: string;
  }>(store.db, `SELECT state, kind, payload_json FROM outbox WHERE id = ?`, outboxId);
  if (!cancelled || row === undefined) return { cancelled };
  if (row.state !== "cancelled") return { cancelled, isHeld: true };
  const payload = parseJsonSafe<Record<string, unknown>>(row.payload_json, {});
  const { inboxId } = payload;
  let reopenedDraftInboxId: string | undefined;
  if (row.kind === "agent_draft_approve" && typeof inboxId === "string") {
    setInboxItemState(store, { id: inboxId, state: "open" });
    reopenUnsentDraft(store, inboxId);
    reopenedDraftInboxId = inboxId;
  }
  return {
    cancelled,
    mail: describeMail(store, { id: outboxId, kind: row.kind, payload }),
    ...(reopenedDraftInboxId === undefined ? {} : { reopenedDraftInboxId }),
  };
}
