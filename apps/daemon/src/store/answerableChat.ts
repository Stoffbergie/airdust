import type { DatabaseSync } from "node:sqlite";

import { queryChatMessages } from "./ChatQueries.ts";
import type { ChatClock } from "./chatTimeLabels.ts";
import { isClosingMessage } from "./closingMessage.ts";
import { isPersonalMessage } from "./whoWaits.ts";

const READ_MESSAGES = 30;
const MAX_MESSAGE_LENGTH = 600;

interface AnswerableChat {
  readonly lastMessageId: string;
  /** Oldest first. The person using Airdust is `me`. */
  readonly messages: ReadonlyArray<{ readonly from: string; readonly text: string }>;
}

/**
 * Reads the end of a chat or a thread when somebody may expect an answer there. The person has to
 * have written in it before, as that shows how they write to these people.
 */
export function readAnswerableChat(
  db: DatabaseSync,
  chat: {
    readonly channelId: string;
    readonly parentId: string | undefined;
    readonly clock: ChatClock;
  },
): AnswerableChat | undefined {
  const newest = queryChatMessages(db, { ...chat, includeParent: true, limit: READ_MESSAGES });
  const last = newest.at(-1);
  if (last === undefined || last.isSelf || last.isDeleted === true) return undefined;
  if (last.body.trim() === "" || isClosingMessage(last.body)) return undefined;
  const messages = newest
    .filter(({ isDeleted, delivery, body }) => !isDeleted && !delivery && body.trim() !== "")
    .slice(-READ_MESSAGES);
  if (!messages.some(({ isSelf }) => isSelf) || !isPersonalMessage(db, last.id)) return undefined;
  return {
    lastMessageId: last.id,
    messages: messages.map(({ isSelf, author, body }) => ({
      from: isSelf ? "me" : author,
      text: body.slice(0, MAX_MESSAGE_LENGTH),
    })),
  };
}
