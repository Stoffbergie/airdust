import { sqlAll, sqlGet } from "../../../store/queryRows.ts";
import type { ParsedChatMessage } from "../../chat/messages/chatMessage.ts";
import { TEMPLATE } from "../whatsappAttachments.ts";
import { findPeerId, type WhatsAppChat } from "../whatsappChats.ts";
import type { WhatsAppDb } from "../whatsappDatabase.ts";
import { readTemplateText } from "../whatsappDetails.ts";
import { readWhatsAppChats, type WhatsAppSession } from "../whatsappFolder.ts";
import { describePhone } from "../whatsappIds.ts";
import {
  findWhatsAppDate,
  readWhatsAppMessages,
  type WhatsAppMessageReader,
} from "../whatsappMessage.ts";
import { readWhatsAppPeople } from "../whatsappPeople.ts";

const NEWEST = Number.MAX_SAFE_INTEGER;
/** Signs that only turn the direction of a text. */
const UNSEEN_RE = /[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

/** What tells a conversation apart from all others in WhatsApp's window. */
export interface WindowChat {
  /** What it can be called there. The first is its name in the list. */
  readonly names: ReadonlyArray<string>;
  /** The digits of the person's number, or nothing for a group and for who hides it. */
  readonly phone: string;
  /** What WhatsApp's search can find it by, the surest first. */
  readonly searches: ReadonlyArray<string>;
  readonly isSelf: boolean;
  /** Whether another conversation has the same name. */
  readonly hasNamesake: boolean;
  /** What others are called whose name starts with this one. */
  readonly longerNames: ReadonlyArray<string>;
  /** Names that several conversations have, so that they cannot be found again in the list. */
  readonly sharedNames: ReadonlyArray<string>;
  /** Newest first, with the words of those that have any. */
  readonly messages: ReadonlyArray<WindowMessage>;
}

interface WindowMessage {
  readonly id: string;
  readonly words: string;
  readonly sentAtMs: number;
  /** Whether another conversation with the same name has these words too. */
  readonly isAlsoElsewhere: boolean;
}

/** A conversation, as far as WhatsApp has it already, and a message that has to be found in it. */
export interface PlaceInWhatsApp {
  readonly externalId: string;
  readonly known: WhatsAppChat | undefined;
  readonly reachesId?: string | undefined;
}

function listOwnNames({ db, sessionKeys }: WhatsAppMessageReader): ReadonlyArray<string> {
  return sqlAll<{ readonly name: string }>(
    db,
    `SELECT ZPARTNERNAME AS name FROM ZWACHATSESSION
     WHERE Z_PK IN (SELECT value FROM json_each(?)) AND ZPARTNERNAME <> ''
     ORDER BY ZLASTMESSAGEDATE DESC`,
    JSON.stringify(sessionKeys),
  ).map(({ name }) => name);
}

interface NamedSession {
  readonly key: number;
  readonly name: string;
}

/** Names that differ only in spaces or signs nobody sees are the same in the window. */
function toShownName(name: string): string {
  return name.normalize("NFC").replace(UNSEEN_RE, "").replaceAll(/\s+/g, " ").trim();
}

function listNamedSessions(db: WhatsAppDb): ReadonlyArray<NamedSession> {
  return sqlAll<NamedSession>(
    db,
    `SELECT Z_PK AS key, ZPARTNERNAME AS name FROM ZWACHATSESSION
     WHERE ZSESSIONTYPE IN (0, 1) AND COALESCE(ZREMOVED, 0) = 0 AND ZPARTNERNAME <> ''`,
  ).map(({ key, name }) => ({ key, name: toShownName(name) }));
}

function listSharedNames(sessions: ReadonlyArray<NamedSession>): ReadonlyArray<string> {
  const names = sessions.map(({ name }) => name);
  return [...new Set(names.filter((name, index) => names.indexOf(name) !== index))];
}

function listLongerNames(
  sessions: ReadonlyArray<NamedSession>,
  name: string,
): ReadonlyArray<string> {
  const start = toShownName(name);
  return sessions
    .map((session) => session.name)
    .filter((other) => other !== start && other.startsWith(start));
}

/** Only letters and digits, because signs become looks in what is read from a message. */
function toLetters(text: string): string {
  return text.normalize("NFC").replaceAll(/[^\p{L}\p{N}]+/gu, "");
}

function readWordsIn(db: WhatsAppDb, sessions: ReadonlyArray<NamedSession>): ReadonlySet<string> {
  const rows = sqlAll<{ readonly text: string; readonly metadata: Uint8Array | null }>(
    db,
    `SELECT COALESCE(m.ZTEXT, '') AS text, f.ZMETADATA AS metadata
     FROM ZWAMESSAGE m LEFT JOIN ZWAMEDIAITEM f ON f.Z_PK = m.ZMEDIAITEM
     WHERE m.ZCHATSESSION IN (SELECT value FROM json_each(?))
       AND (m.ZTEXT <> '' OR m.ZMESSAGETYPE = ${String(TEMPLATE)})`,
    JSON.stringify(sessions.map(({ key }) => key)),
  );
  const words = rows.map(({ text, metadata }) => text || readTemplateText(metadata));
  return new Set(words.filter(Boolean).map(toLetters));
}

function toReader(
  db: WhatsAppDb,
  session: WhatsAppSession,
  known: WhatsAppChat | undefined,
): WhatsAppMessageReader {
  const people = readWhatsAppPeople(db, session);
  return { db, people, session, sessionKeys: known?.sessionKeys ?? [] };
}

/** Whether WhatsApp counts something in a conversation as unread. */
export function isUnreadThere(session: WhatsAppSession, { known }: PlaceInWhatsApp): boolean {
  const unread = readWhatsAppChats(session, (db) =>
    sqlGet(
      db,
      `SELECT 1 FROM ZWACHATSESSION
       WHERE Z_PK IN (SELECT value FROM json_each(?)) AND COALESCE(ZUNREADCOUNT, 0) <> 0`,
      JSON.stringify(known?.sessionKeys ?? []),
    ),
  );
  return unread !== undefined;
}

/**
 * Lists what to search for. WhatsApp finds someone who is saved by the digits of their number, and
 * anybody else only by their number in the groups it shows it in, or by their own name.
 */
function listSearches(
  { people }: WhatsAppMessageReader,
  peerId: string,
  { names, phone }: Pick<WindowChat, "names" | "phone">,
): ReadonlyArray<string> {
  const known = [...names, people.nameOf(peerId)];
  const written = people.findWrittenNumber(peerId) ?? "";
  const isTheirs = written.replaceAll(/\D/g, "") === phone;
  const searches = people.isSaved(peerId)
    ? [phone, ...known]
    : [isTheirs ? written : "", ...known, phone];
  return [...new Set(searches.map(toShownName))].filter((words) => words !== "");
}

/** Goes a page further than the message to reach, because the ones around it show which it is. */
function readBackTo(
  reader: WhatsAppMessageReader,
  reachesId: string | undefined,
): ReadonlyArray<ParsedChatMessage> {
  const reachesSeconds = findWhatsAppDate(reader, reachesId) ?? undefined;
  const { messages, completeFromMs } = readWhatsAppMessages(reader, NEWEST, reachesSeconds);
  if (reachesId === undefined || completeFromMs === 0) return messages;
  return [...readWhatsAppMessages(reader, completeFromMs).messages, ...messages];
}

/** Reads the newest messages of a conversation, back past the one that has to be found in it. */
export function readPlace(
  session: WhatsAppSession,
  { known, reachesId }: PlaceInWhatsApp,
): ReadonlyArray<ParsedChatMessage> {
  return readWhatsAppChats(session, (db) => readBackTo(toReader(db, session, known), reachesId));
}

/**
 * Describes a conversation with its newest messages, back to one of them when that is given. The
 * window of WhatsApp titles someone who is not saved by their number, and not by their own name. It
 * does not know the Contacts of this Mac, so names from there are left out.
 */
export function describeWindowChat(
  session: WhatsAppSession,
  { externalId, known, reachesId }: PlaceInWhatsApp,
): WindowChat {
  const peerId = findPeerId(known, externalId);
  return readWhatsAppChats(session, (db) => {
    const reader = toReader(db, session, known);
    const ownNames = listOwnNames(reader);
    const isTitleKnown = ownNames.length > 0 && !reader.people.isSaved(peerId);
    const names = isTitleKnown ? ownNames : [...ownNames, reader.people.nameOf(peerId)];
    const sessions = listNamedSessions(db);
    const shownNames = new Set(names.map(toShownName));
    const namesakes = sessions.filter(
      ({ key, name }) => shownNames.has(name) && !reader.sessionKeys.includes(key),
    );
    const wordsElsewhere = readWordsIn(db, namesakes);
    const phone = (describePhone(peerId) ?? "").replace("+", "");
    return {
      names: [...new Set(names)],
      phone,
      searches: listSearches(reader, peerId, { names, phone }),
      isSelf: peerId === session.selfId,
      hasNamesake: namesakes.length > 0,
      longerNames: listLongerNames(sessions, names[0] ?? ""),
      sharedNames: listSharedNames(sessions),
      messages: readBackTo(reader, reachesId)
        .map(({ externalId, bodyText, createdAtMs }) => ({
          id: externalId,
          words: bodyText,
          sentAtMs: createdAtMs,
          isAlsoElsewhere: wordsElsewhere.has(toLetters(bodyText)),
        }))
        .toReversed(),
    };
  });
}
