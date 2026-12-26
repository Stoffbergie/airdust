import { sqlGet } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { type ClaimedOutboxRow, verifyAgentDraftPolicy } from "./outboxPolicy.ts";

/** Says why a message may not go out: its account is off, or its agent has lost permission. */
export function findRefusal(
  store: StoreDb,
  message: Pick<ClaimedOutboxRow, "accountId" | "kind" | "payload">,
): string | undefined {
  const account = sqlGet<{ readonly enabled: number }>(
    store.db,
    `SELECT enabled FROM accounts WHERE id = ?`,
    message.accountId,
  );
  if (account?.enabled !== 1) return "error:account_disabled";
  if (message.kind !== "agent_draft_approve") return undefined;
  const policyCheck = verifyAgentDraftPolicy(store, message.payload);
  return policyCheck.ok ? undefined : (policyCheck.reason ?? "error:send_policy_denied");
}

/** Mail can take a while to start, so permission is asked again right before it gets the mail. */
export function watchPermission(store: StoreDb, row: ClaimedOutboxRow): () => string | undefined {
  const { sendingStops } = store;
  return () =>
    store.sendingStops === sendingStops
      ? findRefusal(store, row)
      : "Sending was turned off before this went out";
}
