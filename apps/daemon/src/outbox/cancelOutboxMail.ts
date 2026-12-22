import { parseJsonSafe, sqlGet } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { parseMailAddresses } from "./mailAddresses.ts";

function describeMail(id: string, kind: string, payload: Record<string, unknown>) {
  const text = (key: string) => (typeof payload[key] === "string" ? payload[key] : "");
  if (kind === "mail_reply") {
    const { addresses, invalid } = parseMailAddresses(text("recipients"));
    const legacyMode = addresses.length + invalid.length > 1 ? "all" : "single";
    const replyMode = text("replyMode") || legacyMode;
    return { kind: "reply", inboxId: text("inboxId"), text: text("body"), replyMode };
  }
  if (kind !== "mail_new") return undefined;
  return {
    kind: "new",
    id,
    accountAddress: text("accountAddress"),
    to: text("to"),
    subject: text("subject"),
    body: text("body"),
  };
}

/** Cancels a queued message and returns what was written, so it can be edited again. */
export function cancelOutboxMail(store: StoreDb, outboxId: string) {
  const cancelled = store.cancelOutboxEntry(outboxId);
  const row = sqlGet<{ readonly kind: string; readonly payload_json: string }>(
    store.db,
    `SELECT kind, payload_json FROM outbox WHERE id = ?`,
    outboxId,
  );
  if (!cancelled || row === undefined) return { cancelled };
  const payload = parseJsonSafe<Record<string, unknown>>(row.payload_json, {});
  return { cancelled, mail: describeMail(outboxId, row.kind, payload) };
}
