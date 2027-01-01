import {
  identityOfStored,
  isSameMail,
  isSameMessage,
  messageIdForms,
} from "../../store/mailIdentity.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import {
  findEnvelopeIndex,
  type MailEnvelopeRecord,
  readConversationEnvelopes,
  readEnvelopesByMessageId,
  readEnvelopesByRowId,
  readMailStoreUuid,
  withEnvelopeIndex,
} from "./envelopeReader.ts";
import { type MailRecipients, readRecipients } from "./mailFolderEnvelope.ts";
import { isIndexOfLastSync } from "./mailIndexGeneration.ts";
import {
  type CurrentMailMessage,
  findFileAmong,
  type StoredMailFile,
  withFiles,
} from "./storedMailFiles.ts";

/** A conversation as Apple Mail has it now, and where the stored messages asked about are kept. */
export interface MailConversation {
  readonly messages: ReadonlyArray<CurrentMailMessage>;
  /** Who each of the messages went to, by what it is. */
  readonly recipients: ReadonlyMap<string, MailRecipients>;
  readonly locateFile: (stored: StoredMailFile) => string | undefined;
}

const NOTHING_FOUND = { messages: [], recipients: new Map<string, MailRecipients>() };

/** Finds the first of some stored messages that Mail still has under its number. */
function findAnchor(
  known: ReadonlyArray<StoredMailFile>,
  current: ReadonlyArray<MailEnvelopeRecord>,
): StoredMailFile | undefined {
  const byRowId = new Map(current.map((env) => [String(env.rowId), env]));
  return known.find((message) => {
    const env = byRowId.get(message.external_id);
    return env !== undefined && isSameMessage(message, env);
  });
}

function listRowIds(known: ReadonlyArray<StoredMailFile>): Array<number> {
  return known.map((message) => Number(message.external_id));
}

/**
 * Reads every message Apple Mail keeps of a conversation, wherever it is filed except trash, junk
 * and drafts, oldest first. The conversation is that of the first of the `known` messages Mail
 * still has under its number, in whichever mailbox. There are no messages when there is none, or
 * while the index cannot be read.
 */
export function readMailConversation(
  store: Pick<StoreDb, "db">,
  known: ReadonlyArray<StoredMailFile>,
  mailRoot?: string,
): MailConversation {
  const found = findEnvelopeIndex(mailRoot);
  if (found === undefined) return { ...NOTHING_FOUND, locateFile: findFileAmong([]) };
  try {
    return withEnvelopeIndex(found.indexPath, (db) => {
      const current = readEnvelopesByRowId(db, listRowIds(known));
      const anchor = findAnchor(known, current);
      const conversation =
        anchor === undefined ? [] : readConversationEnvelopes(db, Number(anchor.external_id));
      const mailStore = { versionRoot: found.versionRoot, storeUuid: readMailStoreUuid(db) };
      const messages = withFiles(conversation, mailStore);
      return {
        messages,
        recipients: readRecipients(db, conversation),
        locateFile: findFileAmong([...withFiles(current, mailStore), ...messages]),
      };
    });
  } catch {
    const isNumberingKept = isIndexOfLastSync(store, found);
    return { ...NOTHING_FOUND, locateFile: findFileAmong([], { isNumberingKept }) };
  }
}

/**
 * Reads the conversation of some stored messages in every account, as a mail can reach more than
 * one and can be answered from another. What the own account has as well is only given from there.
 * There is nothing when Mail has none of the messages or while the index cannot be read.
 */
export function readConversationOfAllAccounts(
  known: ReadonlyArray<StoredMailFile>,
): ReadonlyArray<MailEnvelopeRecord> {
  const found = findEnvelopeIndex();
  if (found === undefined) return [];
  try {
    return withEnvelopeIndex(found.indexPath, (db) => {
      const anchor = findAnchor(known, readEnvelopesByRowId(db, listRowIds(known)));
      if (anchor === undefined) return [];
      const conversation = readConversationEnvelopes(db, Number(anchor.external_id), {
        ofAllAccounts: true,
      });
      const own = conversation.filter(({ accountId }) => accountId === anchor.account_id);
      const isCopy = (mail: MailEnvelopeRecord) =>
        mail.accountId !== anchor.account_id && own.some((one) => isSameMail(one, mail));
      const messageIds = own.flatMap(({ rfcMessageId }) => messageIdForms(rfcMessageId));
      const readIds = new Set(conversation.map(({ rowId }) => rowId));
      const otherRows = new Map(
        readEnvelopesByMessageId(db, messageIds)
          .filter((mail) => isCopy(mail) && !readIds.has(mail.rowId))
          .map((copy) => [copy.conversationId, copy.rowId]),
      );
      const elsewhere = [...otherRows.values()].flatMap((rowId) =>
        readConversationEnvelopes(db, rowId, { ofAllAccounts: true }),
      );
      return [...conversation, ...elsewhere].filter((mail) => !isCopy(mail));
    });
  } catch {
    return [];
  }
}

/** Picks one copy of every message, one Apple Mail has downloaded if there is any. */
export function pickCopies(
  conversation: ReadonlyArray<CurrentMailMessage>,
): Map<string, CurrentMailMessage> {
  const copies = new Map<string, CurrentMailMessage>();
  for (const live of conversation) {
    const picked = copies.get(live.rfcMessageId);
    if (picked === undefined || (picked.emlxPath === undefined && live.emlxPath !== undefined)) {
      copies.set(live.rfcMessageId, live);
    }
  }
  return copies;
}

/** The message that was asked for, when another one with its Message-ID shows instead. */
export function findLeftOut(
  asked: StoredMailFile | undefined,
  conversation: {
    readonly rows: ReadonlyArray<StoredMailFile>;
    readonly picked: ReadonlyArray<CurrentMailMessage>;
    readonly messages: ReadonlyArray<CurrentMailMessage>;
  },
): CurrentMailMessage | undefined {
  if (asked === undefined) return undefined;
  const { rows, picked, messages } = conversation;
  const isAsked = (live: CurrentMailMessage) => isSameMessage(asked, live);
  const isStored = rows.some((row) => identityOfStored(row) === identityOfStored(asked));
  return isStored || picked.some(isAsked) ? undefined : messages.find(isAsked);
}
