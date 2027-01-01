import type { DatabaseSync } from "node:sqlite";

import type { ChatNotifyView } from "@airdust/contracts";

import { sqlGet } from "../../../../store/queryRows.ts";
import { FROM_APP_FLAG } from "../messages/chatAuthorId.ts";
import { IS_GROUP_SQL } from "./groupChat.ts";
import {
  ALSO_IN_CHANNEL_FLAG,
  IS_THREAD_REPLY_SQL,
  MENTION_FLAG,
  OWN_THREAD_FLAG,
  SELF_FLAG,
} from "./shownInChannel.ts";

interface NotifyRule {
  readonly reach: ChatNotifyView["reach"];
  /** Only newer messages count. Lies ahead while the conversation is quiet for a time. */
  readonly fromMs: number;
  /** False when the reach is only what came in by default, which can change since. */
  readonly isReachChosen?: boolean | undefined;
}

/** What the person chose to see of a conversation in the inbox. */
export interface ChatNotifyChoice extends NotifyRule {
  readonly quietFor?: "hour" | "tomorrow" | undefined;
  /** Moment of the newest message stored when it was chosen, and what counted up to there. */
  readonly chosenMs?: number | undefined;
  readonly before?: NotifyRule | undefined;
}

/** Whether they chose what comes in, and not only a quiet time. */
export function hasChosenReach({ quietFor, isReachChosen }: ChatNotifyChoice): boolean {
  return quietFor === undefined || isReachChosen === true;
}

type DefaultNotifyReach = "everything" | "posts" | "mentions";

/** What a conversation brings in unless told otherwise. Mentions always come in. */
export interface DefaultNotifyRule {
  /** Later messages all come in. Infinity where not all do. */
  readonly everythingFromMs: number;
  /** Later posts come in. Infinity where they do not. */
  readonly postsFromMs: number;
}

/**
 * SQL for the moment after which everything comes in from conversation `c` unless told otherwise.
 * NULL when only mentions do.
 */
const EVERYTHING_FROM_SQL = `CASE
  WHEN c.kind <> 'dm' OR IFNULL(c.meta_json ->> '$.providerMuted', 0) <> 0
    THEN c.meta_json ->> '$.providerNotifiesAllFromMs'
  WHEN ${IS_GROUP_SQL} THEN IFNULL(c.meta_json ->> '$.everyMessageFromMs', 0)
  ELSE 0 END`;

/** SQL for the moment after which posts come in from conversation `c` unless told otherwise. */
const POSTS_FROM_SQL = `IIF(c.kind = 'channel', c.meta_json ->> '$.postsFromMs', NULL)`;

/**
 * Reads what a conversation brings into the inbox by itself: everything from a direct message or a
 * group that is not muted, or from a channel set to all new messages in Teams, the posts of any
 * other channel that is not muted, and otherwise only mentions.
 */
export function readDefaultNotifyRule(db: DatabaseSync, containerId: string): DefaultNotifyRule {
  const row = sqlGet<{
    readonly everything_from_ms: number | null;
    readonly posts_from_ms: number | null;
  }>(
    db,
    `SELECT ${EVERYTHING_FROM_SQL} AS everything_from_ms, ${POSTS_FROM_SQL} AS posts_from_ms
     FROM containers c WHERE c.id = ?`,
    containerId,
  );
  return {
    everythingFromMs: row?.everything_from_ms ?? Infinity,
    postsFromMs: row?.posts_from_ms ?? Infinity,
  };
}

function readDefaultReachAt(rule: DefaultNotifyRule, writtenAtMs: number): DefaultNotifyReach {
  if (writtenAtMs > rule.everythingFromMs) return "everything";
  return writtenAtMs > rule.postsFromMs ? "posts" : "mentions";
}

/** Reads what a conversation brings in by itself from now on. */
export function readDefaultNotifyReach(db: DatabaseSync, containerId: string): DefaultNotifyReach {
  return readDefaultReachAt(readDefaultNotifyRule(db, containerId), Number.MAX_VALUE);
}

/**
 * Tells how much a choice brings in. A quiet time with nothing chosen before it goes by the default
 * of now. Older versions did not say so, and kept everything then, also from a group.
 */
export function readChosenReach(
  choice: Pick<ChatNotifyChoice, "reach" | "quietFor" | "isReachChosen" | "before"> | undefined,
  defaultReach: DefaultNotifyReach,
): NotifyRule["reach"] {
  if (choice === undefined) return defaultReach;
  const { reach, quietFor, isReachChosen, before } = choice;
  const isOldDefault = reach === "everything" && quietFor !== undefined && before === undefined;
  return isOldDefault || isReachChosen === false ? defaultReach : reach;
}

/** Tells whether a message comes into the inbox. */
export function comesToInbox(
  message: {
    readonly isMention: boolean;
    /** Whether it is a post, or a reply in a thread of the person. */
    readonly comesWithPosts: boolean;
    readonly createdAtMs: number;
  },
  choice: ChatNotifyChoice | undefined,
  defaultRule: DefaultNotifyRule,
): boolean {
  const rule =
    choice?.chosenMs !== undefined && message.createdAtMs <= choice.chosenMs
      ? choice.before
      : choice;
  const { fromMs = 0 } = rule ?? {};
  const reach = readChosenReach(rule, readDefaultReachAt(defaultRule, message.createdAtMs));
  if (message.createdAtMs <= fromMs || reach === "nothing") return false;
  return (
    reach === "everything" || message.isMention || (reach === "posts" && message.comesWithPosts)
  );
}

type ChoicePath = "$.notify" | "$.notify.before";

/** What a choice brings in from conversation `c` for a message of the moment `writtenAt`. */
function buildReachSql(choice: ChoicePath, writtenAt: string): string {
  const defaultReach = `CASE WHEN ${writtenAt} > ${EVERYTHING_FROM_SQL} THEN 'everything'
    WHEN ${writtenAt} > ${POSTS_FROM_SQL} THEN 'posts' ELSE 'mentions' END`;
  const isOldDefault = `c.meta_json ->> '${choice}.reach' = 'everything'
    AND c.meta_json ->> '${choice}.quietFor' IS NOT NULL
    AND c.meta_json ->> '${choice}.before' IS NULL`;
  const isDefault = `(${isOldDefault} OR c.meta_json ->> '${choice}.isReachChosen' IS 0)`;
  return `IFNULL(IIF(${isDefault}, NULL, c.meta_json ->> '${choice}.reach'), ${defaultReach})`;
}

/** SQL that is true for a message `i` that `comesWithPosts` is true for. */
export const COMES_WITH_POSTS_SQL = `((i.flags_mask & ${String(OWN_THREAD_FLAG)}) != 0
  OR (NOT ${IS_THREAD_REPLY_SQL} AND (i.flags_mask & ${String(FROM_APP_FLAG)}) = 0))`;

/** Tells the same of a stored message. */
export function isStoredWithPosts(message: {
  readonly parent_item_id: string | null;
  readonly flags_mask: number;
}): boolean {
  const { parent_item_id: parentId, flags_mask: flags } = message;
  if ((flags & OWN_THREAD_FLAG) !== 0) return true;
  const isInChannel = parentId === null || (flags & ALSO_IN_CHANNEL_FLAG) !== 0;
  return isInChannel && (flags & FROM_APP_FLAG) === 0;
}

/** SQL that is true for a message `i` that this reach brings in. */
function buildIsReachedSql(reachSql: string): string {
  return `CASE ${reachSql}
    WHEN 'everything' THEN 1 WHEN 'mentions' THEN (i.flags_mask & 16) != 0
    WHEN 'posts' THEN (i.flags_mask & 16) != 0 OR ${COMES_WITH_POSTS_SQL} ELSE 0 END`;
}

function buildComesInSql(choice: ChoicePath): string {
  return `(i.created_at > IFNULL(c.meta_json ->> '${choice}.fromMs', 0)
    AND ${buildIsReachedSql(buildReachSql(choice, "i.created_at"))})`;
}

/**
 * SQL that is true for a stored message `i` in conversation `c` that comes into the inbox. One from
 * before the last choice goes by what counted until then.
 */
export const COMES_TO_INBOX_SQL = `IIF(
  i.created_at <= IFNULL(c.meta_json ->> '$.notify.chosenMs', 0),
  ${buildComesInSql("$.notify.before")}, ${buildComesInSql("$.notify")})`;

/**
 * SQL that is true for a stored message `i` that conversation `c` would bring in when it was
 * written now. For those from before its app was connected, when nothing came in yet.
 */
export const WOULD_COME_IN_NOW_SQL = buildIsReachedSql(
  buildReachSql("$.notify", String(Number.MAX_SAFE_INTEGER)),
);

/** SQL for what conversation `c` brought in when the message of its inbox row `i` arrived. */
const INBOX_ROW_REACH_SQL = `IIF(
  i.arrived_at <= IFNULL(c.meta_json ->> '$.notify.chosenMs', 0),
  ${buildReachSql("$.notify.before", "i.arrived_at")}, ${buildReachSql("$.notify", "i.arrived_at")})`;

function buildPostsChosenSql(choice: ChoicePath): string {
  return `(c.meta_json ->> '${choice}.reach' IS 'posts'
    AND IFNULL(c.meta_json ->> '${choice}.isReachChosen', 1))`;
}

/** SQL that is true when all of conversation `c`, or its posts by choice, came in with row `i`. */
export const IS_MORE_THAN_MENTIONS_WANTED_SQL = `(${INBOX_ROW_REACH_SQL} = 'everything'
  OR IIF(i.arrived_at <= IFNULL(c.meta_json ->> '$.notify.chosenMs', 0),
    ${buildPostsChosenSql("$.notify.before")}, ${buildPostsChosenSql("$.notify")}))`;

function buildReachChosenSql(choice: ChoicePath): string {
  return `(c.meta_json ->> '${choice}.reach' IS NOT NULL
    AND IFNULL(c.meta_json ->> '${choice}.isReachChosen', c.meta_json ->> '${choice}.quietFor' IS NULL))`;
}

/** SQL that is true when row `i` came in from a group of many, which the person did not ask for. */
const IS_FROM_LARGE_GROUP_SQL = `(c.kind = 'dm' AND ${IS_GROUP_SQL}
  AND IFNULL(c.meta_json ->> '$.providerMuted', 0) = 0
  AND NOT IIF(i.arrived_at <= IFNULL(c.meta_json ->> '$.notify.chosenMs', 0),
    ${buildReachChosenSql("$.notify.before")}, ${buildReachChosenSql("$.notify")})
  AND i.arrived_at > IFNULL(c.meta_json ->> '$.smallGroupToMs', 0)
  AND NOT IFNULL(i.arrived_at > c.meta_json ->> '$.smallGroupFromMs', 0))`;

/**
 * SQL that is true for inbox row `i` of conversation `c` that only shows a post of others in a
 * channel or a large group, where the person did not choose every message. Nobody needs them for
 * that, so it comes in without a sound.
 */
export const IS_SILENT_POST_SQL = `((${INBOX_ROW_REACH_SQL} = 'posts' OR ${IS_FROM_LARGE_GROUP_SQL}) AND EXISTS (
  SELECT 1 FROM items post WHERE post.id = i.target_id AND (post.flags_mask & ${String(MENTION_FLAG | OWN_THREAD_FLAG | SELF_FLAG)}) = 0))`;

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
