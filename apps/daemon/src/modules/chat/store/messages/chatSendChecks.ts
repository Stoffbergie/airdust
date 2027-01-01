import { KnownFailure } from "@airdust/shared/app/knownFailure";

import type { StoreDb } from "../../../../store/StoreDb.ts";
import type { OutgoingFile } from "../../../outbox/outgoingFiles.ts";
import { quoteStoredMessage } from "./chatQuotes.ts";
import { isThreadedByQuotes } from "./quotedThreads.ts";

export { refuse } from "@airdust/shared/app/knownFailure";

/** A message and what it answers, if anything. */
interface ChatAnswer {
  readonly channelId: string;
  readonly parentId?: string | undefined;
  readonly body: string;
  readonly answersId?: string | undefined;
}

/** Refuses files that no chat would take. */
export function validateChatFiles(files: ReadonlyArray<OutgoingFile>): void {
  const empty = files.find((file) => file.sizeBytes === 0);
  if (empty !== undefined) throw new KnownFailure(`${empty.name} is empty`);
}

/**
 * Refuses an answer that could not go out with the message it answers. One in Teams is taken, and
 * waits once it is sent when that message is gone, so that it can still go without it.
 */
export function assertCanAnswer(store: StoreDb, source: string, options: ChatAnswer): void {
  const { answersId, channelId, parentId, body } = options;
  const isWhatsApp = source === "whatsapp";
  const isAnswer = answersId !== undefined || parentId !== undefined;
  if (isWhatsApp && isAnswer && body.trim().length === 0)
    throw new KnownFailure("Write something to go with your reply");
  if (answersId === undefined) return;
  if (!isWhatsApp && parentId !== undefined && isThreadedByQuotes(store.db, channelId)) return;
  if (!isWhatsApp || quoteStoredMessage(store.db, answersId, channelId) === undefined) {
    throw new KnownFailure("The message you answer is no longer there");
  }
}
