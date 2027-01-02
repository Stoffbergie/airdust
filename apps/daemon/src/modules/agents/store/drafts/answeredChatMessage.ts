// @effect-diagnostics globalDate:off
import type { StoreDb } from "../../../../store/StoreDb.ts";
import type { ChatToAnswer } from "../../../chat/store/list/chatToAnswer.ts";
import { describeQuotedWords } from "../../../chat/store/messages/chatQuotes.ts";
import { formatChatActivityTime } from "../../../chat/store/messages/chatTimeLabels.ts";

/** Describes the message a draft is about, to show it above that draft. */
export function describeAnswered(
  store: StoreDb,
  { name, answered }: Pick<ChatToAnswer, "name" | "answered">,
): string {
  const { author, initials, tint, avatarUrl, text } = answered;
  const time = formatChatActivityTime(answered.createdAt, { nowMs: Date.now(), useUtc: false });
  return JSON.stringify({
    author,
    recipientsLine: `in ${name}`,
    time,
    initials,
    tint,
    avatarUrl: avatarUrl ?? undefined,
    excerpt: describeQuotedWords(store.db, answered.id, { snippet: text }),
  });
}
