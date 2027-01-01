import type { MailThreads } from "../../mailThreads.ts";
import { findFolderMail } from "../folders/FolderMailQuery.ts";
import { isOfEarlierIndex } from "../search/mailIndexGeneration.ts";
import { hasLaterMail } from "../sync/laterMail.ts";
import { shareEnvelopeIndex } from "../sync/sharedEnvelopeIndex.ts";
import { readConversationOfAllAccounts, readCopiesOfThreads } from "./mailConversation.ts";
import { queryMailThreadDetail, queryMailThreadMessages } from "./MailDetailQuery.ts";
import { queryMailedPeople } from "./mailedPeople.ts";
import { listThreadEntries, queryShownThread, queryThreadMessages } from "./MailThreadMessages.ts";
import { hasUnsubscribeLink } from "./scopedMailLinks.ts";
import { readMailThread } from "./ScopedMailThread.ts";

export const mailThreadReader: MailThreads = {
  findFolderMail,
  readDetail: queryMailThreadDetail,
  readDetailMessages: queryMailThreadMessages,
  readShown: queryShownThread,
  readMessages: queryThreadMessages,
  listEntries: listThreadEntries,
  readForAgent: readMailThread,
  hasLaterMail,
  hasUnsubscribeLink,
  readCopies: readCopiesOfThreads,
  readInAllAccounts: readConversationOfAllAccounts,
  isOfEarlierIndex,
  shareReads: shareEnvelopeIndex,
  listPeopleWrittenTo: queryMailedPeople,
};
