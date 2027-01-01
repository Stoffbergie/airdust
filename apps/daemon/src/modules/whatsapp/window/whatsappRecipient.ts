import { sqlGet } from "../../../store/queryRows.ts";
import type { ChatOutboxMessage } from "../../outbox/outboxPolicy.ts";
import { listKeptChatIds } from "../whatsappChats.ts";
import type { WhatsAppDb } from "../whatsappDatabase.ts";
import { readWhatsAppChats, readWhatsAppSession, type WhatsAppSession } from "../whatsappFolder.ts";
import { describePhone } from "../whatsappIds.ts";
import { readWhatsAppPeople } from "../whatsappPeople.ts";

/** Whether the person left a group or was taken out of it. WhatsApp keeps the conversation. */
function hasLeft(db: WhatsAppDb, externalId: string): boolean {
  const left = sqlGet(
    db,
    `SELECT 1 FROM ZWACHATSESSION s JOIN ZWAGROUPINFO g ON g.Z_PK = s.ZGROUPINFO
     WHERE s.ZCONTACTJID = ? AND g.ZSTATE <> 0`,
    externalId,
  );
  return left !== undefined;
}

interface Sender {
  readonly session: WhatsAppSession;
  /** The person by their number where WhatsApp knows it by now, or its own id for them or a group. */
  readonly to: string;
}

/** Finds who to send to, or says why nothing may go there or could be seen to arrive. */
function findRecipient(session: WhatsAppSession, externalId: string): Sender | string {
  return readWhatsAppChats(session, (db) => {
    if (hasLeft(db, externalId)) return "not_in_channel";
    const people = readWhatsAppPeople(db, session);
    if (listKeptChatIds(db, people).has(externalId)) return "whatsapp_not_listed";
    const id = people.idOf(externalId.replace(/^dm:/, ""));
    return { session, to: describePhone(id) ?? id };
  });
}

/** Finds who to send as and to, or says why nothing can be sent to this conversation. */
export function findSender({ accountId }: ChatOutboxMessage, externalId: string): Sender | string {
  try {
    const session = readWhatsAppSession();
    if (session?.accountId !== accountId) return "whatsapp_signed_out";
    return findRecipient(session, externalId);
  } catch {
    return "whatsapp_unreadable";
  }
}
