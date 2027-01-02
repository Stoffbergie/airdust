import { nameWordlessMessage } from "@airdust/shared/chat/nameWordless";

import type { ChatEntry } from "../../../workspace/workspaceTypes.ts";
import { readReply, saveReply } from "../../writing/drafts/savedDrafts.ts";

function describeWords({ blocks, attachments }: ChatEntry): string {
  const words = blocks
    .filter(({ kind }) => kind !== "quote" && kind !== "pictures")
    .map(({ spans }) => spans.map(({ text }) => text).join(""))
    .join(" ")
    .trim();
  return words || nameWordlessMessage(attachments.map(({ name }) => name));
}

/** Makes the text in the box of a chat an answer to one of its messages. */
export function answerMessage(boxKey: string, msg: ChatEntry): void {
  const answered = {
    messageId: msg.id,
    author: msg.isSelf ? "You" : msg.author,
    text: describeWords(msg),
  };
  saveReply(boxKey, { ...readReply(boxKey), answered });
}
