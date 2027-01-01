// @effect-diagnostics globalDate:off

import { sqlAll, sqlGet } from "../../store/queryRows.ts";
import { UNSAVED_PERSON_KIND } from "../chat/store/list/ChatListQuery.ts";
import type { ListedChatConversation } from "../chat/sync/chatDriver.ts";
import { readWhatsAppChangeKeys } from "./whatsappChanges.ts";
import { toEpochMs, type WhatsAppDb } from "./whatsappDatabase.ts";
import { isWhatsAppPerson, toWhatsAppId } from "./whatsappIds.ts";
import { IS_WRITTEN_SQL } from "./whatsappMessage.ts";
import type { WhatsAppPeople } from "./whatsappPeople.ts";

const SECOND_MS = 1000;
/** Another number makes Airdust read every chat once more, after it learned to read more of them. */
const READING_VERSION = 8;
/** Set on a chat the person locked, which WhatsApp only shows after a fingerprint or code. */
const LOCKED_FLAG = 0x20000;
const IS_KEPT_SQL = `(COALESCE(s.ZHIDDEN, 0) <> 0
  OR COALESCE(s.ZFLAGS, 0) & ${String(LOCKED_FLAG)} <> 0)`;
/** Whether a chat is in the list of WhatsApp: not deleted, hidden or locked. */
const IS_SHOWN_SQL = `COALESCE(s.ZREMOVED, 0) = 0 AND NOT ${IS_KEPT_SQL}`;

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

/** Leaves out what is not a chat, such as broadcasts and channels, and what WhatsApp does not show. */
const SESSIONS_SQL = `
  SELECT s.Z_PK AS key, s.ZCONTACTJID AS jid, COALESCE(s.ZPARTNERNAME, '') AS name,
    s.ZSESSIONTYPE = 1 AS isGroup, COALESCE(s.ZUNREADCOUNT, 0) AS unread,
    COALESCE(s.ZARCHIVED, 0) AS isArchived, p.ZMUTEDUNTIL AS mutedUntil,
    s.ZLASTMESSAGEDATE AS lastDate, COALESCE(s.ZMESSAGECOUNTER, 0) AS counter,
    (SELECT count(*) FROM ZWAGROUPMEMBER g WHERE g.ZCHATSESSION = s.Z_PK AND g.ZISACTIVE = 1)
      AS memberCount
  FROM ZWACHATSESSION s LEFT JOIN ZWACHATPUSHCONFIG p ON p.ZJID = s.ZCONTACTJID
  WHERE s.ZSESSIONTYPE IN (0, 1) AND s.ZCONTACTJID <> '' AND s.ZLASTMESSAGEDATE > 0
    AND ${IS_SHOWN_SQL}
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
export function toWhatsAppChatId(personOrGroupId: string): string {
  return isWhatsAppPerson(personOrGroupId) ? `dm:${personOrGroupId}` : personOrGroupId;
}

/** Every id the chat of a session may have in Airdust. */
function listChatIds(jid: string, people: WhatsAppPeople): ReadonlyArray<string> {
  return [...people.listIds(people.idOf(jid)), toWhatsAppId(jid)].map(toWhatsAppChatId);
}

/**
 * Keeps a chat under the id it has in Airdust. WhatsApp can find out later which number is behind
 * an id that hides it, and then the same chat may not start over as another one. When both ids were
 * chats already, they become one under the number.
 */
function findChatId(jid: string, people: WhatsAppPeople, storedIds: ReadonlySet<string>): string {
  const ids = listChatIds(jid, people);
  return ids.find((chatId) => storedIds.has(chatId)) ?? toWhatsAppChatId(people.idOf(jid));
}

/**
 * Lists the chats that are locked or hidden in WhatsApp, so Airdust cannot see what arrives there.
 * One that was deleted is not among them: it comes back into the list with the next message.
 */
export function listKeptChatIds(db: WhatsAppDb, people: WhatsAppPeople): ReadonlySet<string> {
  const sessions = sqlAll<{
    readonly jid: string;
    readonly isShown: number;
    readonly isKept: number;
  }>(
    db,
    `SELECT s.ZCONTACTJID AS jid, ${IS_SHOWN_SQL} AS isShown, ${IS_KEPT_SQL} AS isKept
     FROM ZWACHATSESSION s
     WHERE s.ZSESSIONTYPE IN (0, 1) AND s.ZCONTACTJID <> ''`,
  );
  const listIds = (rows: typeof sessions) => rows.flatMap(({ jid }) => listChatIds(jid, people));
  const shownIds = new Set(listIds(sessions.filter(({ isShown }) => isShown === 1)));
  const keptIds = listIds(sessions.filter(({ isKept }) => isKept === 1));
  return new Set(keptIds.filter((id) => !shownIds.has(id)));
}

/** Marks the part of an activity key that is a name, where the others are sessions. */
const NAME_MARK = "name-";

/** Whether messages came into a chat with a session it did not have when it was last read. */
export function hasNewSession(before: string, now: string): boolean {
  const listKeys = (activityKey: string) =>
    activityKey
      .split(" ")
      .filter((part) => !part.startsWith(NAME_MARK))
      .map((part) => part.split(":")[0]);
  const known = new Set(listKeys(before));
  return listKeys(now).some((key) => !known.has(key));
}

/** Whether someone has another added name than when the chat was read. */
export function hasNewAddedName(before: string, now: string): boolean {
  const known = new Set(before.split(" "));
  return now.split(" ").some((part) => part.startsWith(NAME_MARK) && !known.has(part));
}

/** Whether a chat was read before Airdust learned to read more of its messages. */
export function hasNewReading(before: string, now: string): boolean {
  const listVersions = (activityKey: string) =>
    activityKey
      .split(" ")
      .filter((part) => !part.startsWith(NAME_MARK))
      .map((part) => part.split(":").at(-1));
  const known = new Set(listVersions(before));
  return listVersions(now).some((version) => !known.has(version));
}

/** A conversation, and where WhatsApp keeps its messages. */
export interface WhatsAppChat {
  /** More than one when WhatsApp keeps a conversation with someone under both of their ids. */
  readonly sessionKeys: ReadonlyArray<number>;
  /** Every id Airdust may have it under, as both ids of someone could be chats before. */
  readonly chatIds: ReadonlyArray<string>;
  readonly listed: ListedChatConversation;
  /** When it makes itself heard again, or zero. */
  readonly mutedUntilMs: number;
}

/** Names the person or group a chat is with, by the id WhatsApp has for them now. */
export function findPeerId(chat: WhatsAppChat | undefined, externalId: string): string {
  return chat?.listed.container.identity.value ?? externalId.replace(/^dm:/, "");
}

function describeAddedName(name: string | undefined): ReadonlyArray<string> {
  return name === undefined ? [] : [`${NAME_MARK}${encodeURIComponent(name)}`];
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
        identity: {
          subjectId: peerId,
          kind: isGroup || people.isSaved(peerId) ? "whatsapp_user" : UNSAVED_PERSON_KIND,
          value: peerId,
        },
      },
      activityKey: [
        ...sessions.map(({ key, lastDate, counter }) =>
          [key, lastDate, counter, changes.get(key) ?? "", READING_VERSION].join(":"),
        ),
        ...describeAddedName(isGroup ? undefined : people.findAddedName(peerId)),
      ].join(" "),
      latestMs: toEpochMs(newest.lastDate),
      readUpToMs: readUpToMs(db, sessions),
      isMuted: newest.isArchived === 1 || mutedUntilMs > Date.now(),
    };
    return [
      {
        sessionKeys: sessions.map(({ key }) => key),
        chatIds: sessions.flatMap(({ jid }) => listChatIds(jid, people)),
        listed,
        mutedUntilMs,
      },
    ];
  };
  const chats = [...sessionsByChat].flatMap(([externalId, sessions]) =>
    listChat(externalId, sessions),
  );
  return new Map(chats.map((chat) => [chat.listed.container.externalId, chat]));
}
