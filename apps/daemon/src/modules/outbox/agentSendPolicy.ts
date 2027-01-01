import { parseJsonSafe, sqlGet } from "../../store/queryRows.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import {
  hasValidSignature,
  readSignedRights,
  type SignedConnectionRow,
} from "../agents/store/AgentConnectionQueries.ts";
import { isAnswered } from "./alreadyAnswered.ts";
import { readQueuedReaction } from "./chat/agentReaction.ts";
import type { ClaimedOutboxRow } from "./outboxPolicy.ts";

/** A message in the outbox, with what its permission to go out depends on. */
export type OutgoingMessage = Pick<ClaimedOutboxRow, "id" | "accountId" | "kind" | "payload">;

interface DraftPolicyRow {
  readonly agent_id: string;
  readonly account_id: string;
  readonly channel_id: string | null;
  /** What it answers. Nothing for a message of its own. */
  readonly reply_json: string | null;
}

/** Whether the message this answers got another answer, or cannot be told any more. */
function isOvertaken(store: StoreDb, { id, accountId, payload }: OutgoingMessage): boolean {
  const read = (key: string) => (typeof payload[key] === "string" ? payload[key] : undefined);
  const answeredItemId = read("answeredItemId");
  if (answeredItemId === undefined) return true;
  const place = {
    threadId: read("threadId"),
    channelId: read("channelId"),
    parentId: read("parentId"),
  };
  return isAnswered(store, { accountId, ...place, answeredItemId }, id);
}

/**
 * Says why a message that nobody approved may not go out, or nothing when it may. It is asked each
 * time such a message is about to go out, and depends on nothing that was found out before.
 */
function refuseUnapproved(
  store: StoreDb,
  conn: SignedConnectionRow,
  draft: DraftPolicyRow,
  message: OutgoingMessage,
): string | undefined {
  if (!readSignedRights(conn).write.includes(draft.account_id)) return "error:agent_may_not_send";
  const reaction = readQueuedReaction(message.payload);
  const { channelId = null } = reaction ?? message.payload;
  if (channelId !== draft.channel_id) return "error:agent_other_chat";
  if (draft.reply_json === null || reaction !== undefined) return undefined;
  return isOvertaken(store, message) ? "error:agent_already_answered" : undefined;
}

/** Re-verifies agent connection MAC, revocation, and account scope inside claim TX. */
export function verifyAgentDraftPolicy(
  store: StoreDb,
  message: OutgoingMessage,
): { readonly ok: boolean; readonly reason?: string | undefined } {
  const { payload } = message;
  const draftId = typeof payload["draftId"] === "string" ? payload["draftId"] : "";
  if (draftId.length === 0) return { ok: false, reason: "error:missing_draft_id" };
  const draft = sqlGet<DraftPolicyRow>(
    store.db,
    `SELECT agent_id, account_id, channel_id, reply_json FROM drafts WHERE id = ?`,
    draftId,
  );
  if (draft === undefined) return { ok: false, reason: "error:draft_not_found" };
  if (draft.agent_id === "local-user") {
    return { ok: true };
  }
  const conn = sqlGet<SignedConnectionRow>(
    store.db,
    `SELECT id, token_hash, account_ids_json, groups_json, send_policy, revoked, auth_generation, mac
     FROM connections WHERE id = ?`,
    draft.agent_id,
  );
  if (conn === undefined || conn.revoked === 1) {
    return { ok: false, reason: "error:agent_revoked" };
  }
  if (!hasValidSignature(store, conn)) return { ok: false, reason: "error:agent_mac_invalid" };
  const allowedAccounts = parseJsonSafe<Array<string>>(conn.account_ids_json, []);
  if (!allowedAccounts.includes(draft.account_id)) {
    return { ok: false, reason: "error:agent_account_not_scoped" };
  }
  if (payload["sentByAgent"] !== 1) return { ok: true };
  const reason = refuseUnapproved(store, conn, draft, message);
  return reason === undefined ? { ok: true } : { ok: false, reason };
}
