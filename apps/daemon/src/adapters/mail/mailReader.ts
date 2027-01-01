import { shownFolderMessageId } from "../../store/mailIdentity.ts";
import type { MailReader } from "../mailReading.ts";
import { readMailAttachmentBytes, readShownMessage } from "./attachmentReader.ts";
import { decodeAttachmentBytes } from "./emlxParser.ts";
import {
  isFiledOutOfSight,
  readMailByMessageId,
  readMailFolderEnvelopeById,
  readShownFolderMessage,
} from "./mailFolderEnvelope.ts";
import { discoverMailFolders, readMailFolderItems, toFolderItem } from "./mailFolders.ts";
import { personMeta } from "./mailSyncHelpers.ts";
import { queryItemAttachments, readLiveBody } from "./MailThreadMessages.ts";
import { mailThreadReader } from "./mailThreadReader.ts";
import { keepMailWordIndexIn } from "./mailWordIndex.ts";
import {
  describeNewestMail,
  describeReadableMail,
  findUnstoredMail,
  indexMailTexts,
  prepareMailSearch,
  readDeletedCheck,
  readThreadNaming,
  searchUnstoredMail,
} from "./SearchMailQuery.ts";
import { readMessageFile } from "./storedMailFiles.ts";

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
    findByMessageId: (messageId) => readMailByMessageId(messageId),
    isFiledOutOfSight,
    readBody: (env) => readLiveBody(readShownFolderMessage(shownFolderMessageId(env)) ?? env),
    readFileText: readMessageFile,
    listStoredAttachments: queryItemAttachments,
    listFiles: (store, shownId) =>
      (readShownMessage(store, shownId)?.attachments ?? []).map((file) => ({
        ...file,
        read: () => decodeAttachmentBytes(file),
      })),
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
