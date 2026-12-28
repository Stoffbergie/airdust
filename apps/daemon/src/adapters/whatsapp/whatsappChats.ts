// @effect-diagnostics globalDate:off

import { sqlAll, sqlGet } from "../../store/queryRows.ts";
import type { ListedChatConversation } from "../chatDriver.ts";
import { readWhatsAppChangeKeys } from "./whatsappChanges.ts";
import { toEpochMs, type WhatsAppDb } from "./whatsappDatabase.ts";
import { isWhatsAppPerson, toWhatsAppId } from "./whatsappIds.ts";
import { IS_WRITTEN_SQL } from "./whatsappMessage.ts";
import type { WhatsAppPeople } from "./whatsappPeople.ts";

const SECOND_MS = 1000;

interface SessionRow {
  readonly key: number;
  readonly jid: string;
  readonly name: string;
  readonly isGroup: number;
  readonly unread: number;
  readonly isArchived: number;
  readonly mutedUntil: number | null;
  readonly lastDate: number;
  readonly counter: number;
  readonly memberCount: number;
}

/** Leaves out what is not a chat: broadcasts, statuses, channels, and what was deleted or hidden. */
const SESSIONS_SQL = `
  SELECT s.Z_PK AS key, s.ZCONTACTJID AS jid, COALESCE(s.ZPARTNERNAME, '') AS name,
    s.ZSESSIONTYPE = 1 AS isGroup, COALESCE(s.ZUNREADCOUNT, 0) AS unread,
    COALESCE(s.ZARCHIVED, 0) AS isArchived, p.ZMUTEDUNTIL AS mutedUntil,
    s.ZLASTMESSAGEDATE AS lastDate, COALESCE(s.ZMESSAGECOUNTER, 0) AS counter,
    (SELECT count(*) FROM ZWAGROUPMEMBER g WHERE g.ZCHATSESSION = s.Z_PK AND g.ZISACTIVE = 1)
      AS memberCount
  FROM ZWACHATSESSION s LEFT JOIN ZWACHATPUSHCONFIG p ON p.ZJID = s.ZCONTACTJID
  WHERE s.ZSESSIONTYPE IN (0, 1) AND s.ZCONTACTJID <> '' AND s.ZLASTMESSAGEDATE > 0
    AND COALESCE(s.ZREMOVED, 0) = 0 AND COALESCE(s.ZHIDDEN, 0) = 0
  ORDER BY s.ZLASTMESSAGEDATE DESC`;

/** Everything read until right before the oldest message WhatsApp counts as unread. */
function readUpToMs(db: WhatsAppDb, sessions: ReadonlyArray<SessionRow>): number {
  const sessionKeys = JSON.stringify(sessions.map(({ key }) => key));
  const oldestUnreadMs = sessions.map(({ key, unread }) => {
    if (unread <= 0) return undefined;
    const oldestUnread = sqlGet<{ readonly date: number; readonly position: number }>(
      db,
      `SELECT date, (
         SELECT count(*) FROM ZWAMESSAGE e
         WHERE e.ZCHATSESSION IN (SELECT value FROM json_each(?1)) AND e.ZMESSAGEDATE = date
           AND (e.ZSORT, e.Z_PK) < (sort, id)) AS position
       FROM (SELECT ZMESSAGEDATE AS date, ZSORT AS sort, Z_PK AS id FROM ZWAMESSAGE
         WHERE ZCHATSESSION = ?2 AND ZISFROMME = 0 AND ${IS_WRITTEN_SQL}
         ORDER BY ZSORT DESC LIMIT ?3)
       ORDER BY date, sort, id LIMIT 1`,
      sessionKeys,
      key,
      unread,
    );
    return oldestUnread && toEpochMs(oldestUnread.date) + oldestUnread.position;
  });
  const latestMs = toEpochMs(sessions[0]?.lastDate ?? 0);
  return Math.min(
    ...oldestUnreadMs.map((ms) => (ms === undefined ? latestMs + SECOND_MS : ms - 1)),
  );
}

/** A person's own id belongs to them, so the chat with them gets another one. */
function toChatId(personOrGroupId: string): string {
  return isWhatsAppPerson(personOrGroupId) ? `dm:${personOrGroupId}` : personOrGroupId;
}

/**
 * Keeps a chat under the id it has in Airdust. WhatsApp can find out later which number is behind
 * an id that hides it, and then the same chat may not start over as another one. When both ids were
 * chats already, they become one under the number.
 */
function findChatId(jid: string, people: WhatsAppPeople, storedIds: ReadonlySet<string>): string {
  const id = people.idOf(jid);
  const ids = [...people.listIds(id), toWhatsAppId(jid)].map(toChatId);
  return ids.find((chatId) => storedIds.has(chatId)) ?? toChatId(id);
}

/** Whether messages came into a chat with a session it did not have when it was last read. */
export function hasNewSession(before: string, now: string): boolean {
  const listKeys = (activityKey: string) =>
    activityKey.split(" ").map((part) => part.split(":")[0]);
  const known = new Set(listKeys(before));
  return listKeys(now).some((key) => !known.has(key));
}

/** A conversation, and where WhatsApp keeps its messages. */
export interface WhatsAppChat {
  /** More than one when WhatsApp keeps a conversation with someone under both of their ids. */
  readonly sessionKeys: ReadonlyArray<number>;
  readonly listed: ListedChatConversation;
  /** When it makes itself heard again, or zero. */
  readonly mutedUntilMs: number;
}

/** Lists the conversations that are open in WhatsApp, newest first. */
export function listWhatsAppChats(
  db: WhatsAppDb,
  people: WhatsAppPeople,
  account: { readonly accountId: string; readonly workspaceName: string },
  storedIds: ReadonlySet<string>,
): ReadonlyMap<string, WhatsAppChat> {
  const changes = readWhatsAppChangeKeys(db);
  const sessionsByChat = Map.groupBy(sqlAll<SessionRow>(db, SESSIONS_SQL), ({ jid }) =>
    findChatId(jid, people, storedIds),
  );
  const listChat = (externalId: string, sessions: ReadonlyArray<SessionRow>): WhatsAppChat[] => {
    const [newest] = sessions;
    if (newest === undefined) return [];
    const peerId = people.idOf(newest.jid);
    const isGroup = newest.isGroup === 1;
    const mutedUntilMs = toEpochMs(newest.mutedUntil);
    const listed: ListedChatConversation = {
      container: {
        ...account,
        source: "whatsapp",
        kind: "dm",
        externalId,
        name: isGroup ? newest.name || "Group" : people.nameOf(peerId),
        topic: "",
        memberCount: isGroup ? newest.memberCount : 2,
        identity: { subjectId: peerId, kind: "whatsapp_user", value: peerId },
      },
      activityKey: sessions
        .map(({ key, lastDate, counter }) =>
          [key, lastDate, counter, changes.get(key) ?? ""].join(":"),
        )
        .join(" "),
      latestMs: toEpochMs(newest.lastDate),
      readUpToMs: readUpToMs(db, sessions),
      isMuted: newest.isArchived === 1 || mutedUntilMs > Date.now(),
    };
    return [{ sessionKeys: sessions.map(({ key }) => key), listed, mutedUntilMs }];
  };
  const chats = [...sessionsByChat].flatMap(([externalId, sessions]) =>
    listChat(externalId, sessions),
  );
  return new Map(chats.map((chat) => [chat.listed.container.externalId, chat]));
}
