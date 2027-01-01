import {
  ALSO_IN_CHANNEL_FLAG,
  DELETED_FLAG,
  MENTION_FLAG,
  OWN_THREAD_FLAG,
  SELF_FLAG,
  UNNAMED_FLAG,
} from "../store/list/shownInChannel.ts";
import { FROM_APP_FLAG, FROM_WORKFLOW_FLAG } from "../store/messages/chatAuthorId.ts";
import type { ParsedChatMessage } from "./chatMessage.ts";

/** Puts what is known of a message in the flags it is stored with. */
export function buildMessageFlags(message: ParsedChatMessage, isSelf: boolean): number {
  const mention = message.isMention ? MENTION_FLAG : 0;
  const alsoInChannel = message.isAlsoInChannel === true ? ALSO_IN_CHANNEL_FLAG : 0;
  const unnamed = message.unnamedSource === undefined ? 0 : UNNAMED_FLAG;
  const fromApp = message.app === undefined ? 0 : FROM_APP_FLAG;
  const fromWorkflow = message.app === "workflow" ? FROM_WORKFLOW_FLAG : 0;
  const self = isSelf ? SELF_FLAG : 0;
  const deleted = message.isDeleted === true ? DELETED_FLAG : 0;
  const inOwnThread = message.isInOwnThread === true ? OWN_THREAD_FLAG : 0;
  return mention | inOwnThread | alsoInChannel | unnamed | fromApp | fromWorkflow | self | deleted;
}
