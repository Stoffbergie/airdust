import type { MailReader } from "../mailReading.ts";
import { personMeta } from "./mailSyncHelpers.ts";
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

export const mailReader: MailReader = {
  search: { searchUnstored: searchUnstoredMail, findUnstored: findUnstoredMail },
  upkeep: {
    keepWordsIn: keepMailWordIndexIn,
    describeReadable: describeReadableMail,
    describeNewest: describeNewestMail,
    prepare: prepareMailSearch,
    indexTexts: indexMailTexts,
  },
  nameThreads: readThreadNaming,
  describeSender: ({ senderEmail, senderName }) => personMeta(senderEmail, senderName, false),
  readDeletedCheck,
};
