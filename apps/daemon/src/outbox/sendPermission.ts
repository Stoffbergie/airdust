import { sqlGet } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { type OutgoingMessage, verifyAgentDraftPolicy } from "./agentSendPolicy.ts";
import type { ClaimedOutboxRow } from "./outboxPolicy.ts";
import { NEVER_CONNECTED } from "./waitingForNetwork.ts";

/** Says why a message may not go out: its account or channel is off, or its agent lost permission. */
export function findRefusal(store: StoreDb, message: OutgoingMessage): string | undefined {
  const account = sqlGet<{ readonly enabled: number }>(
    store.db,
    `SELECT enabled FROM accounts WHERE id = ?`,
    message.accountId,
  );
  if (account?.enabled !== 1) return "error:account_disabled";
  const channelId =
    typeof message.payload["channelId"] === "string" ? message.payload["channelId"] : "";
  if (channelId !== "") {
    const container = sqlGet<{ readonly is_included: number }>(
      store.db,
      `SELECT is_included FROM containers WHERE id = ? AND account_id = ?`,
      channelId,
      message.accountId,
    );
    if (container?.is_included === 0) return "error:channel_disabled";
  }
  const wasDraft =
    message.kind === "agent_draft_approve" || typeof message.payload["draftId"] === "string";
  if (!wasDraft) return undefined;
  const policyCheck = verifyAgentDraftPolicy(store, message);
  return policyCheck.ok ? undefined : (policyCheck.reason ?? "error:send_policy_denied");
}

/** Says why a message that was claimed may not go out after all, or nothing when it may. */
export type SendCheck = () => string | undefined;

/**
 * Mail, sign-ins, and file uploads can take a while, so this is asked again right before a message
 * is handed over. One that is stopped by staying offline goes back to the queue.
 */
export function watchPermission(
  store: StoreDb,
  row: ClaimedOutboxRow,
  isOffline: () => boolean = () => false,
): SendCheck {
  const { sendingStops } = store;
  return () => {
    if (!store.allowSend || store.sendingStops !== sendingStops) return "error:sending_off";
    return findRefusal(store, row) ?? (isOffline() ? NEVER_CONNECTED : undefined);
  };
}
