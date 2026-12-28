// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFSP from "node:fs/promises";

import type { PersonPicture } from "../../store/personPictures.ts";
import { sqlAll } from "../../store/queryRows.ts";
import type { ChatDriver } from "../chatDriver.ts";
import { sniffRasterImage } from "../rasterImage.ts";
import { findKeptMedia } from "./whatsappFiles.ts";
import { readWhatsAppChats, type WhatsAppSession } from "./whatsappFolder.ts";
import { describePhone } from "./whatsappIds.ts";
import { readWhatsAppPeople } from "./whatsappPeople.ts";

function readMemberIds(
  session: WhatsAppSession,
  sessionKeys: ReadonlyArray<number>,
): ReadonlyArray<string> {
  return readWhatsAppChats(session, (db) => {
    const people = readWhatsAppPeople(db, session);
    const rows = sqlAll<{ readonly jid: string }>(
      db,
      `SELECT ZMEMBERJID AS jid FROM ZWAGROUPMEMBER
       WHERE ZISACTIVE = 1 AND ZMEMBERJID <> ''
         AND ZCHATSESSION IN (SELECT value FROM json_each(?1))
       UNION SELECT ZCONTACTJID FROM ZWACHATSESSION
       WHERE ZSESSIONTYPE = 0 AND Z_PK IN (SELECT value FROM json_each(?1))`,
      JSON.stringify(sessionKeys),
    );
    return [...new Set([session.selfId, ...rows.map(({ jid }) => people.idOf(jid))])];
  });
}

/** Reads the newest small picture WhatsApp still has of someone, under either of their two ids. */
async function readPicture(
  session: WhatsAppSession,
  personId: string,
): Promise<PersonPicture | undefined> {
  const paths = readWhatsAppChats(session, (db) => {
    const ids = JSON.stringify(readWhatsAppPeople(db, session).listIds(personId));
    return sqlAll<{ readonly path: string }>(
      db,
      `SELECT ZPATH AS path FROM ZWAPROFILEPICTUREITEM
       WHERE ZPATH <> '' AND ZJID IN (SELECT value FROM json_each(?))
       ORDER BY ZREQUESTDATE DESC`,
      ids,
    ).map(({ path }) => path);
  });
  const [file] = paths.flatMap((path) => findKeptMedia("", `${path}.thumb`) ?? []);
  if (file === undefined) return undefined;
  const bytes = await NodeFSP.readFile(file.path);
  const contentType = sniffRasterImage(bytes);
  return contentType === null ? undefined : { contentType, bytes };
}

/** Reads who is in a chat, what they are called and what they look like. */
export function createWhatsAppPeopleReader(
  session: WhatsAppSession,
  findSessionKeys: (externalId: string) => ReadonlyArray<number>,
): Pick<ChatDriver, "fetchMemberIds" | "fetchPeople" | "fetchPicture"> {
  return {
    fetchMemberIds: async ({ externalId }) => {
      const sessionKeys = findSessionKeys(externalId);
      if (sessionKeys.length === 0) return { personIds: [], isComplete: false };
      return { personIds: readMemberIds(session, sessionKeys), isComplete: true };
    },
    fetchPeople: async (personIds, { onFound }) => {
      const found = readWhatsAppChats(session, (db) => {
        const people = readWhatsAppPeople(db, session);
        return personIds.map((personId) => ({
          personId,
          name: people.nameOf(personId),
          role: describePhone(personId) ?? "",
          email: "",
          isBot: false,
        }));
      });
      onFound(found);
    },
    fetchPicture: (personId) => readPicture(session, personId.toLowerCase()),
  };
}
