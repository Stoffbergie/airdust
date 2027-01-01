import { sqlAll } from "../../store/queryRows.ts";
import type { WhatsAppDb } from "./whatsappDatabase.ts";

/** How many of the newest messages are looked at for edits, reactions, downloads and deletions. */
const MAX_WATCHED = 2000;
const WATCHED_SQL = `SELECT * FROM ZWAMESSAGE ORDER BY Z_PK DESC LIMIT ${String(MAX_WATCHED)}`;

/** Core Data counts every change of a row in `Z_OPT`, so a changed message changes this sum. */
const CHANGES_SQL = `m.Z_OPT + COALESCE(i.Z_OPT, 0) + COALESCE(f.Z_OPT, 0)`;
const WITH_DETAILS_SQL = `LEFT JOIN ZWAMESSAGEINFO i ON i.Z_PK = m.ZMESSAGEINFO
  LEFT JOIN ZWAMEDIAITEM f ON f.Z_PK = m.ZMEDIAITEM`;

/** Reads for each chat something that changes together with any of its watched messages. */
export function readWhatsAppChangeKeys(db: WhatsAppDb): ReadonlyMap<number, string> {
  const rows = sqlAll<{ readonly sessionKey: number; readonly changes: string }>(
    db,
    `SELECT m.ZCHATSESSION AS sessionKey, count(*) || '.' || sum(${CHANGES_SQL}) AS changes
     FROM (${WATCHED_SQL}) m ${WITH_DETAILS_SQL} GROUP BY m.ZCHATSESSION`,
  );
  return new Map(rows.map(({ sessionKey, changes }) => [sessionKey, changes]));
}

interface WatchedMessage {
  readonly key: number;
  readonly date: number;
  readonly changes: number;
}

/** The watched messages of one conversation, and from which key on all are watched. */
export interface WatchedMessages {
  readonly byKey: ReadonlyMap<number, WatchedMessage>;
  readonly fromKey: number;
}

export function readWatchedMessages(
  db: WhatsAppDb,
  sessionKeys: ReadonlyArray<number>,
): WatchedMessages {
  const rows = sqlAll<WatchedMessage & { readonly fromKey: number }>(
    db,
    `WITH watched AS (${WATCHED_SQL})
     SELECT m.Z_PK AS key, m.ZMESSAGEDATE AS date, ${CHANGES_SQL} AS changes,
       (SELECT iif(count(*) < ${String(MAX_WATCHED)}, 0, min(Z_PK)) FROM watched) AS fromKey
     FROM watched m ${WITH_DETAILS_SQL}
     WHERE m.ZCHATSESSION IN (SELECT value FROM json_each(?))`,
    JSON.stringify(sessionKeys),
  );
  return { byKey: new Map(rows.map((row) => [row.key, row])), fromKey: rows[0]?.fromKey ?? 0 };
}

/** Finds the date of the oldest message that is new, changed or gone, leaving out older ones. */
export function findOldestChange(
  before: WatchedMessages | undefined,
  now: WatchedMessages,
  sinceDate: number,
): number {
  const changed = [...now.byKey.values()].filter(
    ({ key, changes }) => before?.byKey.get(key)?.changes !== changes,
  );
  const gone = [...(before?.byKey.values() ?? [])].filter(
    ({ key }) => key >= now.fromKey && !now.byKey.has(key),
  );
  const dates = [...changed, ...gone].map(({ date }) => date).filter((date) => date >= sinceDate);
  return Math.min(...dates);
}
