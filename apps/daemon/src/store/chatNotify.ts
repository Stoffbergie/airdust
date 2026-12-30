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
  /** For a quiet time: whether they had chosen the reach that comes after it. */
  readonly isReachChosen?: boolean | undefined;
  /** Moment of the newest message stored when it was chosen, and what counted up to there. */
  readonly chosenMs?: number | undefined;
  readonly before?: NotifyRule | undefined;
}

/** Whether they chose what comes in, and not only a quiet time. */
export function hasChosenReach({ quietFor, isReachChosen }: ChatNotifyChoice): boolean {
  return quietFor === undefined || isReachChosen === true;
}

type DefaultNotifyReach = "everything" | "mentions";

/** What comes into the inbox from conversation `c` unless told otherwise. */
const DEFAULT_REACH_SQL = `IIF(IFNULL(c.meta_json ->> '$.providerMuted', 0) = 0
  AND (IFNULL(c.meta_json ->> '$.providerNotifiesAll', 0) = 1
    OR (c.kind = 'dm' AND NOT ${IS_GROUP_SQL})), 'everything', 'mentions')`;

/**
 * Reads what a conversation brings into the inbox by itself: everything from a direct message, or
 * from a channel set to all new messages in Teams, unless muted, and else only mentions.
 */
export function readDefaultNotifyReach(db: DatabaseSync, containerId: string): DefaultNotifyReach {
  const row = sqlGet<{ readonly reach: DefaultNotifyReach }>(
    db,
    `SELECT ${DEFAULT_REACH_SQL} AS reach FROM containers c WHERE c.id = ?`,
    containerId,
  );
  return row?.reach ?? "mentions";
}

/**
 * Tells how much a choice brings in. A quiet time with nothing chosen before it kept what came in
 * by default then, which was everything from a group too, so that goes by the default of now.
 */
export function readChosenReach(
  choice: Pick<ChatNotifyChoice, "reach" | "quietFor" | "before"> | undefined,
  defaultReach: DefaultNotifyReach,
): NotifyRule["reach"] {
  if (choice === undefined) return defaultReach;
  const { reach, quietFor, before } = choice;
  const isOldDefault = reach === "everything" && quietFor !== undefined && before === undefined;
  return isOldDefault ? defaultReach : reach;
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
  const { fromMs = 0 } = rule ?? {};
  const reach = readChosenReach(rule, defaultReach);
  if (message.createdAtMs <= fromMs || reach === "nothing") return false;
  return reach === "everything" || message.isMention;
}

function buildReachSql(choice: "$.notify" | "$.notify.before"): string {
  const isOldDefault = `c.meta_json ->> '${choice}.reach' = 'everything'
    AND c.meta_json ->> '${choice}.quietFor' IS NOT NULL
    AND c.meta_json ->> '${choice}.before' IS NULL`;
  return `(i.created_at > IFNULL(c.meta_json ->> '${choice}.fromMs', 0)
    AND CASE IIF(${isOldDefault}, ${DEFAULT_REACH_SQL},
                 IFNULL(c.meta_json ->> '${choice}.reach', ${DEFAULT_REACH_SQL}))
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
  const { fromMs = 0, quietFor } = choice ?? {};
  const reach = readChosenReach(choice, defaultReach);
  if (reach === "nothing") return { reach, quietFor: "always" };
  if (quietFor !== undefined && fromMs > nowMs) return { reach: "nothing", quietFor };
  return { reach };
}
