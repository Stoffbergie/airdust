import type { MailThreads } from "../mailThreads.ts";
import { findFolderMail } from "./FolderMailQuery.ts";
import { hasLaterMail } from "./laterMail.ts";
import { readCopiesOfThreads } from "./mailConversation.ts";
import { queryMailThreadDetail } from "./MailDetailQuery.ts";
import { queryMailedPeople } from "./mailedPeople.ts";
import { listThreadEntries, queryShownThread, queryThreadMessages } from "./MailThreadMessages.ts";
import { hasUnsubscribeLink } from "./scopedMailLinks.ts";
import { readMailThread } from "./ScopedMailThread.ts";
import { shareEnvelopeIndex } from "./sharedEnvelopeIndex.ts";

export const mailThreadReader: MailThreads = {
  findFolderMail,
  readDetail: queryMailThreadDetail,
  readShown: queryShownThread,
  readMessages: queryThreadMessages,
  listEntries: listThreadEntries,
  readForAgent: readMailThread,
  hasLaterMail,
  hasUnsubscribeLink,
  readCopies: readCopiesOfThreads,
  shareReads: shareEnvelopeIndex,
  listPeopleWrittenTo: queryMailedPeople,
};
