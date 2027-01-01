import { findChatAppOf } from "../adapters/appModules.ts";
import type { MessageText } from "./writtenContent.ts";

/** Refuses a text that is too long for the app it goes to. */
export function requireChatLength(accountId: string, text: MessageText): void {
  findChatAppOf(accountId)?.requireLength?.(text);
}
