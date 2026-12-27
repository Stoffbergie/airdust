import type { DatabaseSync } from "node:sqlite";

import type { ChatNotifyView } from "@airdust/contracts";

import { IS_GROUP_SQL } from "./groupChat.ts";
import { sqlGet } from "./queryRows.ts";

interface NotifyRule {
  readonly reach: ChatNotifyView["reach"];
  /** Only newer messages count. Lies ahead while the conversation is quiet for a time. */
  readonly fromMs: number;
}

/** What the person chose to see of a conversation in the inbox. */
export interface ChatNotifyChoice extends NotifyRule {
  readonly quietFor?: "hour" | "tomorrow" | undefined;
  /** Moment of the newest message stored when it was chosen, and what counted up to there. */
  readonly chosenMs?: number | undefined;
  readonly before?: NotifyRule | undefined;
}

type DefaultNotifyReach = "everything" | "mentions";

/** What comes into the inbox from conversation `c` unless told otherwise. */
const DEFAULT_REACH_SQL = `IIF(c.kind = 'dm' AND IFNULL(c.meta_json ->> '$.providerMuted', 0) = 0
  AND NOT ${IS_GROUP_SQL}, 'everything', 'mentions')`;

/**
 * Reads what a conversation brings into the inbox by itself: everything from a direct message that
 * is not muted, and only mentions from a group or channel.
 */
export function readDefaultNotifyReach(db: DatabaseSync, containerId: string): DefaultNotifyReach {
  const row = sqlGet<{ readonly reach: DefaultNotifyReach }>(
    db,
    `SELECT ${DEFAULT_REACH_SQL} AS reach FROM containers c WHERE c.id = ?`,
    containerId,
  );
  return row?.reach ?? "mentions";
}

/** Tells whether a message comes into the inbox. */
export function comesToInbox(
  message: { readonly isMention: boolean; readonly createdAtMs: number },
  choice: ChatNotifyChoice | undefined,
  defaultReach: DefaultNotifyReach,
): boolean {
  const rule =
    choice?.chosenMs !== undefined && message.createdAtMs <= choice.chosenMs
      ? choice.before
      : choice;
  const { reach = defaultReach, fromMs = 0 } = rule ?? {};
  if (message.createdAtMs <= fromMs || reach === "nothing") return false;
  return reach === "everything" || message.isMention;
}

function buildReachSql(choice: "$.notify" | "$.notify.before"): string {
  return `(i.created_at > IFNULL(c.meta_json ->> '${choice}.fromMs', 0)
    AND CASE IFNULL(c.meta_json ->> '${choice}.reach', ${DEFAULT_REACH_SQL})
          WHEN 'everything' THEN 1 WHEN 'mentions' THEN (i.flags_mask & 16) != 0 ELSE 0 END)`;
}

/**
 * SQL that is true for a stored message `i` in conversation `c` that comes into the inbox. One from
 * before the last choice goes by what counted until then.
 */
export const COMES_TO_INBOX_SQL = `IIF(
  i.created_at <= IFNULL(c.meta_json ->> '$.notify.chosenMs', 0),
  ${buildReachSql("$.notify.before")}, ${buildReachSql("$.notify")})`;

/** Says what the person sees of a conversation in the inbox at this moment. */
export function describeNotify(
  choice: ChatNotifyChoice | undefined,
  defaultReach: DefaultNotifyReach,
  nowMs: number,
): ChatNotifyView {
  const { reach = defaultReach, fromMs = 0, quietFor } = choice ?? {};
  if (reach === "nothing") return { reach, quietFor: "always" };
  if (quietFor !== undefined && fromMs > nowMs) return { reach: "nothing", quietFor };
  return { reach };
}
