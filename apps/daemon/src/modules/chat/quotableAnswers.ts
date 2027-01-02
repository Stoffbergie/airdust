import type { StoreDb } from "../../store/StoreDb.ts";
import { canQuoteMessage } from "../appModules.ts";
import { chooseQuote } from "./store/messages/quotedThreads.ts";

interface AnswerPlace {
  readonly channelId: string;
  readonly parentId?: string | undefined;
  readonly answersId?: string | undefined;
}

/** Whether the app of a chat can quote what is answered there, as far as that is known beforehand. */
export function canQuoteAnswered(store: StoreDb, place: AnswerPlace): boolean {
  const quotesId = place.answersId ?? chooseQuote(store.db, place);
  return quotesId === undefined || canQuoteMessage(store, place.channelId, quotesId);
}
