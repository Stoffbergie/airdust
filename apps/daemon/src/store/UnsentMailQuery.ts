import type { DatabaseSync } from "node:sqlite";

import type { UnsentMailView } from "@airdust/contracts";
import { labelRecipients } from "@airdust/shared/mailRecipients";

import { listFileNames } from "../outbox/outgoingFiles.ts";
import { WAITING_FOR_MAIL } from "../outbox/waitingMail.ts";
import { HELD_BY_AIRDUST, IS_LOOKING_SQL, WAITING_FOR_NETWORK } from "../outbox/waitReasons.ts";
import { parseJsonSafe, sqlAll } from "./queryRows.ts";

const MAX_UNSENT = 200;
const PREVIEW_LENGTH = 160;

const UNSENT_KINDS: Readonly<Record<string, UnsentMailView["kind"]>> = {
  mail_new: "new",
  mail_reply: "reply",
  agent_draft_approve: "agent-draft",
};

interface UnsentRow {
  readonly id: string;
  readonly kind: string;
  readonly account_address: string;
  readonly state: Exclude<UnsentMailView["state"], "waiting"> | "pending_undo";
  readonly provider_ref: string | null;
  readonly payload_json: string;
}

function draftAddresses(raw: string): string {
  return parseJsonSafe<Array<{ readonly email?: string }>>(raw || "[]", [])
    .map((entry) => entry.email ?? "")
    .filter((email) => email.length > 0)
    .join(", ");
}

function mapUnsentRow(row: UnsentRow): UnsentMailView {
  const payload = parseJsonSafe<Record<string, unknown>>(row.payload_json, {});
  const text = (key: string) => (typeof payload[key] === "string" ? payload[key] : "");
  const saysWhy = row.state !== "staged_no_send" || HELD_BY_AIRDUST.has(row.provider_ref);
  const isAgentDraft = row.kind === "agent_draft_approve";
  const recipients = isAgentDraft
    ? { to: draftAddresses(text("toJson")), cc: draftAddresses(text("ccJson")) }
    : { to: text("to") || text("recipients"), cc: text("cc"), bcc: text("bcc") };
  const body = isAgentDraft
    ? [...parseJsonSafe<Array<string>>(text("bodyParagraphsJson"), []), text("closingText")].join(
        " ",
      )
    : text("body");
  return {
    id: row.id,
    kind: UNSENT_KINDS[row.kind] ?? "new",
    state: row.state === "pending_undo" ? "waiting" : row.state,
    reason: saysWhy ? (row.provider_ref ?? undefined) : undefined,
    inboxId: text("inboxId") || undefined,
    accountAddress: row.account_address,
    recipients: labelRecipients(recipients),
    subject: text("subject"),
    preview: (body.trim() || listFileNames(payload)).replace(/\s+/g, " ").slice(0, PREVIEW_LENGTH),
  };
}

/**
 * Lists mail that waits for a connection or for Apple Mail, was held back, failed, or may not have
 * arrived, newest first.
 */
export function queryUnsentMail(db: DatabaseSync): Array<UnsentMailView> {
  return sqlAll<UnsentRow>(
    db,
    `SELECT id, kind, account_address, state, provider_ref, payload_json FROM outbox
     WHERE (state IN ('staged_no_send', 'failed', 'uncertain')
         OR state = 'pending_undo' AND provider_ref IN ('${WAITING_FOR_MAIL}', '${WAITING_FOR_NETWORK}')
         OR ${IS_LOOKING_SQL})
       AND (kind IN ('mail_new', 'mail_reply')
         OR (kind = 'agent_draft_approve' AND json_extract(payload_json, '$.kind') = 'mail'))
     ORDER BY created_at DESC LIMIT ?`,
    MAX_UNSENT,
  ).map(mapUnsentRow);
}
