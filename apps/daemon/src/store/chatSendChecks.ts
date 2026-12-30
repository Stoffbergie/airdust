import { KnownFailure } from "@airdust/shared/knownFailure";

import { isTeamsPicture } from "../adapters/teams/teamsPictures.ts";
import type { OutgoingFile } from "../outbox/outgoingFiles.ts";
import { quoteStoredMessage } from "./chatQuotes.ts";
import { isThreadedByQuotes } from "./quotedThreads.ts";
import type { StoreDb } from "./StoreDb.ts";

export { refuse } from "@airdust/shared/knownFailure";

/** A message and what it answers, if anything. */
interface ChatAnswer {
  readonly channelId: string;
  readonly parentId?: string | undefined;
  readonly body: string;
  readonly answersId?: string | undefined;
}

/** Refuses files that the app of a chat would not take. */
export function validateChatFiles(source: string, files: ReadonlyArray<OutgoingFile>): void {
  const empty = files.find((file) => file.sizeBytes === 0);
  if (empty !== undefined) throw new KnownFailure(`${empty.name} is empty`);
  if (source === "teams" && !files.every(isTeamsPicture)) {
    throw new KnownFailure(
      "Teams keeps files in SharePoint, so only pictures can be sent from here",
    );
  }
}

/** Refuses an answer that could not go out with the message it answers. */
export function assertCanAnswer(store: StoreDb, source: string, options: ChatAnswer): void {
  const { answersId, channelId, parentId, body } = options;
  const isWhatsApp = source === "whatsapp";
  const isAnswer = answersId !== undefined || parentId !== undefined;
  if (isWhatsApp && isAnswer && body.trim().length === 0)
    throw new KnownFailure("Write something to go with your reply");
  if (answersId === undefined) return;
  const canQuote =
    isWhatsApp || (parentId !== undefined && isThreadedByQuotes(store.db, channelId));
  if (!canQuote || quoteStoredMessage(store.db, answersId, channelId) === undefined) {
    throw new KnownFailure("The message you answer is no longer there");
  }
}
