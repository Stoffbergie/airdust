export const ALSO_IN_CHANNEL_FLAG = 128;
/** Set on a chat message when its conversation inbox item is flagged, so trimming keeps it. */
export const FLAGGED_CHAT_FLAG = 4;
/** Set on a message for the person that was read in its thread, in the channel or in the inbox. */
export const READ_FLAG = 512;
/** Set on a message that mentions the signed-in person. */
export const MENTION_FLAG = 16;
/** Set on a message with someone in it who still has to be named. */
export const UNNAMED_FLAG = 256;
/** Set on what the person wrote themselves. */
export const SELF_FLAG = 8;
/** Set on a reply that came into a thread the person started or had written in by then. */
export const OWN_THREAD_FLAG = 8192;
/** Set on what stays in the place of a deleted message. */
export const DELETED_FLAG = 4096;

/**
 * SQL that is true for a conversation `c` whose provider has no threads: a WhatsApp chat, or a
 * Teams one that is not a channel. A message there that starts by quoting another one is a reply to
 * it.
 */
export const HAS_QUOTED_THREADS_SQL = `(c.source IN ('teams', 'whatsapp') AND c.kind = 'dm')`;

/** Tells the same of a conversation as its provider lists it. */
export function hasQuotedThreads(conversation: {
  readonly source: string;
  readonly kind: string;
}): boolean {
  return ["teams", "whatsapp"].includes(conversation.source) && conversation.kind === "dm";
}

/** SQL that is true for a reply `i` that was not also sent to its channel. */
export const IS_THREAD_REPLY_SQL = `(i.parent_item_id IS NOT NULL
  AND (i.flags_mask & ${String(ALSO_IN_CHANNEL_FLAG)}) = 0)`;

/**
 * SQL that is true for a reply `i` in conversation `c` that is only in its thread and was not read
 * there or put away. How far the conversation itself was read says nothing about it.
 */
export const IS_UNREAD_REPLY_SQL = `(${IS_THREAD_REPLY_SQL}
  AND (i.flags_mask & ${String(READ_FLAG)}) = 0
  AND i.created_at > IFNULL(c.meta_json ->> '$.inboxPutAwayMs', 0))`;

/**
 * SQL that is true for a message `i` that its conversation shows. Replies are only in their thread,
 * except one that was also sent to the channel and one whose first message is older than what is
 * stored of the conversation. A reply older than that itself is not shown either.
 */
export const SHOWN_IN_CHANNEL_SQL = `(
  i.parent_item_id IS NULL OR (i.flags_mask & ${String(ALSO_IN_CHANNEL_FLAG)}) != 0
  OR NOT EXISTS (
    SELECT 1 FROM containers c LEFT JOIN items p ON p.id = i.parent_item_id
    WHERE c.id = i.container_id
      AND (i.created_at < IFNULL(json_extract(c.meta_json, '$.completeFromMs'), 0)
        OR p.created_at >= IFNULL(json_extract(c.meta_json, '$.completeFromMs'), 0))))`;

/**
 * SQL that is true for a message `i` that a window shows, with the conversation drawn from the
 * moment in a parameter on. It adds replies to what is further back, see `withRepliesToEarlier`.
 */
export function isShownFromSql(parameter: string): string {
  return `(${SHOWN_IN_CHANNEL_SQL} OR (i.created_at >= ${parameter} AND EXISTS (
    SELECT 1 FROM containers c JOIN items p ON p.id = i.parent_item_id
    WHERE c.id = i.container_id AND ${HAS_QUOTED_THREADS_SQL} AND p.created_at < ${parameter})))`;
}
