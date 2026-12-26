import { labelRecipients } from "@airdust/shared/mailRecipients";

import { reopenUnsentDraft } from "../store/draftApprovals.ts";
import { setInboxItemState } from "../store/InboxMutations.ts";
import { parseJsonSafe, sqlGet } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { parseMailAddresses } from "./mailAddresses.ts";
import { parseOutgoingFiles } from "./outgoingFiles.ts";
import { readWritten } from "./writtenContent.ts";

/** Describes a mail outbox row the way the composer needs it to edit the mail again. */
export function describeMail(
  id: string,
  kind: string,
  payload: Record<string, unknown>,
  mayHaveBeenSent = false,
) {
  const held = mayHaveBeenSent ? { mayHaveBeenSent } : {};
  const text = (key: string) => (typeof payload[key] === "string" ? payload[key] : "");
  const attachments = parseOutgoingFiles(payload["attachments"]);
  const signed = payload["withSignature"] === false ? { withSignature: false } : {};
  if (kind === "mail_reply") {
    const { addresses, invalid } = parseMailAddresses(text("recipients"));
    const legacyMode = addresses.length + invalid.length > 1 ? "all" : "single";
    const replyMode = text("replyMode") || legacyMode;
    return {
      kind: "reply",
      id: text("sendId") || undefined,
      inboxId: text("inboxId"),
      text: text("body"),
      written: readWritten(payload["written"]),
      replyMode,
      recipients: labelRecipients({ to: text("to") || text("recipients"), cc: text("cc") }),
      attachments,
      answeredItemId: text("answeredItemId") || undefined,
      outboxIds: [id],
      ...signed,
      ...held,
    };
  }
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
    attachments,
    missingFiles: payload["attachmentNames"] ?? [],
    original: parseOutgoingFiles([payload["original"]])[0],
    ...signed,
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
  if (row.kind === "agent_draft_approve" && typeof inboxId === "string") {
    setInboxItemState(store, { id: inboxId, state: "open" });
    reopenUnsentDraft(store, inboxId);
  }
  return { cancelled, mail: describeMail(outboxId, row.kind, payload) };
}
