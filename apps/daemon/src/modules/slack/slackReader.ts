import type { ChatBodyBlock } from "@airdust/contracts";

import type { AppTopic } from "../appModule.ts";
import { UNNAMED_PERSON } from "../chat/messages/chatMessage.ts";
import { parseSlackMarkup } from "./messages/slackMarkup.ts";
import { readSlackUserGroup } from "./people/slackUserGroupCache.ts";

/** Reads what a channel is for. Slack writes that the way it writes messages. */
export function readSlackTopic(topic: AppTopic): ReadonlyArray<ChatBodyBlock> {
  return parseSlackMarkup(topic.text, {
    userName: (id) => topic.findPersonName(id.toLowerCase()) ?? UNNAMED_PERSON,
    channelName: topic.findChatName,
    userGroup: (id) => readSlackUserGroup(topic.accountId, id),
  });
}
