import { readEmlxFile } from "./emlxParser.ts";
import {
  findEnvelopeIndex,
  type MailEnvelopeRecord,
  readEnvelopesByRowId,
  readMailStoreUuid,
  withEnvelopeIndex,
} from "./envelopeReader.ts";
import { isSameMessage, type StoredMailIdentity } from "./mailIdentity.ts";
import { mailboxDirectory, resolveEmlxPath } from "./mailPaths.ts";

/** A stored message and the file it was last read from. */
export interface StoredMailFile extends StoredMailIdentity {
  readonly body_ref: string | null;
}

interface CurrentMailFile {
  readonly env: MailEnvelopeRecord;
  readonly emlxPath: string | undefined;
}

function readCurrentFiles(
  rowIds: ReadonlyArray<number>,
  mailRoot: string | undefined,
): Map<number, CurrentMailFile> {
  try {
    const found = findEnvelopeIndex(mailRoot);
    if (found === undefined) return new Map();
    return withEnvelopeIndex(found.indexPath, (db) => {
      const storeUuid = readMailStoreUuid(db);
      return new Map(
        readEnvelopesByRowId(db, rowIds).map((env) => {
          const emlxPath = resolveEmlxPath({
            versionRoot: found.versionRoot,
            mailboxRelPath: mailboxDirectory(env.mailboxUrl),
            storeUuid,
            rowId: env.rowId,
          });
          return [env.rowId, { env, emlxPath }];
        }),
      );
    });
  } catch {
    return new Map();
  }
}

function bareMessageId(messageId: string): string {
  return /<([^<>]+)>/.exec(messageId)?.[1] ?? messageId.trim();
}

/** Whether a file says itself that it is the stored message. One without a Message-ID cannot. */
function isFileOf(message: StoredMailFile, emlxPath: string): boolean {
  const file = readEmlxFile(emlxPath);
  if (file === undefined || file.messageId === "") return false;
  return (
    bareMessageId(file.messageId) === bareMessageId(message.global_key) &&
    file.from.toLowerCase().includes(message.sender_email.toLowerCase())
  );
}

/**
 * Finds the files of stored messages: where Apple Mail keeps each one now, or else the file it was
 * last read from. After Mail has rebuilt its index either can be another message's, which is never
 * returned, and neither is a file when both messages go by the same Message-ID. The last known file
 * is only opened when a message is asked for that needs it.
 */
export function locateStoredMailFiles(
  messages: ReadonlyArray<StoredMailFile>,
  mailRoot?: string,
): (message: StoredMailFile) => string | undefined {
  const current = readCurrentFiles(
    messages.map((message) => Number(message.external_id)),
    mailRoot,
  );
  return (message) => {
    const live = current.get(Number(message.external_id));
    if (live !== undefined && isSameMessage(message, live.env)) {
      if (live.emlxPath !== undefined) return live.emlxPath;
    } else if (live?.env.rfcMessageId === message.global_key) {
      return undefined;
    }
    const { body_ref: lastFile } = message;
    return lastFile !== null && isFileOf(message, lastFile) ? lastFile : undefined;
  };
}
