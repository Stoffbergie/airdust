import type { DatabaseSync } from "node:sqlite";

import { readShownFolderMessage } from "../adapters/mail/mailFolderEnvelope.ts";
import { inGeneration, readCurrentGeneration } from "../adapters/mail/mailIndexGeneration.ts";
import { makeThreadAndInboxIds } from "../adapters/mail/mailSyncHelpers.ts";
import type { MailThreadKey } from "./MailThreadMessages.ts";
import { readDeletedCheck } from "./SearchMailQuery.ts";

/** A mail Airdust did not store itself, with the conversation it is in. */
export interface FolderMail extends MailThreadKey {
  readonly messageId: string;
  readonly subject: string;
}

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
  if (readDeletedCheck({ db })(env)) return undefined;
  const numbered = inGeneration(env, readCurrentGeneration({ db }));
  return {
    messageId,
    accountId: env.accountId,
    threadId: makeThreadAndInboxIds(numbered, false).threadId,
    subject: env.subject,
    known: {
      external_id: String(env.rowId),
      account_id: env.accountId,
      global_key: env.rfcMessageId,
      sender_email: env.senderEmail,
      created_at: env.dateReceivedMs,
      body_ref: null,
    },
  };
}
