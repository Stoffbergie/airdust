import { sqlGet } from "../../store/queryRows.ts";
import type { SeenUpTo } from "../chat/store/messages/seenUpTo.ts";
import { toEpochMs } from "./whatsappDatabase.ts";
import { readSeenAtMs } from "./whatsappDetails.ts";
import { readWhatsAppChats, type WhatsAppSession } from "./whatsappFolder.ts";
import { IS_WRITTEN_SQL } from "./whatsappMessage.ts";
import { readWhatsAppPeople } from "./whatsappPeople.ts";

/** What WhatsApp calls a message that was read, or played. */
const SEEN_STATUS = 8;
/** WhatsApp keeps whole seconds, and Airdust sets messages of the same second apart. */
const SAME_SECOND_MS = 999;

/** Reads up to which own message the other person has read, unless the chat is a group. */
export function readWhatsAppSeen(
  session: WhatsAppSession,
  sessionKeys: ReadonlyArray<number>,
): ReadonlyArray<SeenUpTo> | undefined {
  return readWhatsAppChats(session, (db) => {
    const isGroup = sqlGet(
      db,
      `SELECT 1 FROM ZWACHATSESSION
       WHERE ZSESSIONTYPE = 1 AND Z_PK IN (SELECT value FROM json_each(?))`,
      JSON.stringify(sessionKeys),
    );
    if (isGroup !== undefined) return undefined;
    const row = sqlGet<{
      readonly jid: string;
      readonly date: number;
      readonly receiptInfo: Uint8Array | null;
    }>(
      db,
      `SELECT s.ZCONTACTJID AS jid, m.ZMESSAGEDATE AS date, i.ZRECEIPTINFO AS receiptInfo
       FROM ZWAMESSAGE m JOIN ZWACHATSESSION s ON s.Z_PK = m.ZCHATSESSION
       LEFT JOIN ZWAMESSAGEINFO i ON i.Z_PK = m.ZMESSAGEINFO
       WHERE m.ZCHATSESSION IN (SELECT value FROM json_each(?))
         AND m.ZISFROMME = 1 AND m.ZMESSAGESTATUS = ${String(SEEN_STATUS)} AND ${IS_WRITTEN_SQL}
       ORDER BY m.ZMESSAGEDATE DESC LIMIT 1`,
      JSON.stringify(sessionKeys),
    );
    if (row === undefined) return [];
    return [
      {
        personId: readWhatsAppPeople(db, session).idOf(row.jid),
        upToMs: toEpochMs(row.date) + SAME_SECOND_MS,
        atMs: readSeenAtMs(row.receiptInfo),
      },
    ];
  });
}
