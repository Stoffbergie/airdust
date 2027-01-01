import type { DatabaseSync } from "node:sqlite";

import type { FolderMail } from "../../mailThreads.ts";
import { toStoredMailFile } from "../../mailThreads.ts";
import { inGeneration, readCurrentGeneration } from "../search/mailIndexGeneration.ts";
import { readDeletedCheck } from "../search/SearchMailQuery.ts";
import { makeThreadAndInboxIds } from "../sync/mailSyncHelpers.ts";
import { readShownFolderMessage } from "./mailFolderEnvelope.ts";

/**
 * Finds a mail that only Apple Mail has, in the allowed accounts. Its conversation leaves out trash
 * and junk, so look for the mail in there before anything of it is given away.
 */
export function findFolderMail(
  db: DatabaseSync,
  accountIds: ReadonlyArray<string>,
  id: string,
): FolderMail | undefined {
  const messageId = id.replace(/^mail-row-/, "folder-row-");
  const env = readShownFolderMessage(messageId);
  if (env === undefined || !accountIds.includes(env.accountId)) return undefined;
  if (readDeletedCheck(db)(env)) return undefined;
  const numbered = inGeneration(env, readCurrentGeneration({ db }));
  return {
    messageId,
    accountId: env.accountId,
    threadId: makeThreadAndInboxIds(numbered, false).threadId,
    subject: env.subject,
    known: toStoredMailFile(env),
  };
}
