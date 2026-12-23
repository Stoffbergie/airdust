import type { StoreDb } from "../../store/StoreDb.ts";
import {
  findEnvelopeIndex,
  readConversationEnvelopes,
  readEnvelopesByRowId,
  readMailStoreUuid,
  withEnvelopeIndex,
} from "./envelopeReader.ts";
import { isSameMessage } from "./mailIdentity.ts";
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
  readonly locateFile: (stored: StoredMailFile) => string | undefined;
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
  if (found === undefined) return { messages: [], locateFile: findFileAmong([]) };
  try {
    return withEnvelopeIndex(found.indexPath, (db) => {
      const rowIds = known.map((message) => Number(message.external_id));
      const current = readEnvelopesByRowId(db, rowIds);
      const byRowId = new Map(current.map((env) => [String(env.rowId), env]));
      const anchor = known.find((message) => {
        const env = byRowId.get(message.external_id);
        return env !== undefined && isSameMessage(message, env);
      });
      const conversation =
        anchor === undefined ? [] : readConversationEnvelopes(db, Number(anchor.external_id));
      const mailStore = { versionRoot: found.versionRoot, storeUuid: readMailStoreUuid(db) };
      const messages = withFiles(conversation, mailStore);
      return {
        messages,
        locateFile: findFileAmong([...withFiles(current, mailStore), ...messages]),
      };
    });
  } catch {
    const isNumberingKept = isIndexOfLastSync(store, found);
    return { messages: [], locateFile: findFileAmong([], { isNumberingKept }) };
  }
}
