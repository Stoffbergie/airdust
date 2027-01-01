import type { MailReader } from "../mailReading.ts";
import {
  isFiledOutOfSight,
  readMailByMessageId,
  readMailFolderEnvelopeById,
  readShownFolderMessage,
} from "./folders/mailFolderEnvelope.ts";
import { discoverMailFolders, readMailFolderItems, toFolderItem } from "./folders/mailFolders.ts";
import {
  readMailAttachmentBytes,
  readShownMessage,
  toMailFile,
} from "./reading/attachmentReader.ts";
import { queryItemAttachments, readLiveBody } from "./reading/MailThreadMessages.ts";
import { mailThreadReader } from "./reading/mailThreadReader.ts";
import { sanitizeMailHtml } from "./reading/sanitizeMailHtml.ts";
import { readMessageFile } from "./reading/storedMailFiles.ts";
import { keepMailWordIndexIn } from "./search/mailWordIndex.ts";
import {
  describeNewestMail,
  describeReadableMail,
  findUnstoredMail,
  indexMailTexts,
  prepareMailSearch,
  readDeletedCheck,
  readThreadNaming,
  searchUnstoredMail,
} from "./search/SearchMailQuery.ts";
import { shownFolderMessageId } from "./store/mailIdentity.ts";
import { personMeta } from "./sync/mailSyncHelpers.ts";

export const mailReader: MailReader = {
  search: { searchUnstored: searchUnstoredMail, findUnstored: findUnstoredMail },
  upkeep: {
    keepWordsIn: keepMailWordIndexIn,
    describeReadable: describeReadableMail,
    describeNewest: describeNewestMail,
    prepare: prepareMailSearch,
    indexTexts: indexMailTexts,
  },
  messages: {
    findByShownId: readShownFolderMessage,
    findByRowId: (rowId) => readMailFolderEnvelopeById(rowId),
    findByMessageId: readMailByMessageId,
    isFiledOutOfSight,
    readBody: (env) => readLiveBody(readShownFolderMessage(shownFolderMessageId(env)) ?? env),
    readFile: readMessageFile,
    readContent: readShownMessage,
    cleanHtml: sanitizeMailHtml,
    listStoredAttachments: queryItemAttachments,
    listFiles: (store, shownId) =>
      (readShownMessage(store, shownId)?.attachments ?? []).map(toMailFile),
    readAttachment: readMailAttachmentBytes,
  },
  folders: {
    list: (enabledAccountIds) => discoverMailFolders(undefined, enabledAccountIds),
    readItems: readMailFolderItems,
    toItem: toFolderItem,
  },
  threads: mailThreadReader,
  nameThreads: readThreadNaming,
  describeSender: ({ senderEmail, senderName }) => personMeta(senderEmail, senderName, false),
  readDeletedCheck,
};
