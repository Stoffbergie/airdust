// @effect-diagnostics globalDate:off
import type { WrittenText } from "@airdust/contracts";
import { linkAddresses } from "@airdust/shared/writing/writtenText";

import {
  ChatUnsentError,
  classifyChatSendError,
  classifyChatSendStatus,
  classifyUnsentError,
} from "../../chat/messages/chatSendFailure.ts";
import type { OutboxDeliveryOutcome } from "../../outbox/outboxPolicy.ts";
import type { SendCheck } from "../../outbox/sendPermission.ts";
import type { SharedFiles } from "../files/teamsSharedFiles.ts";
import type { uploadTeamsPictures } from "../people/teamsPictures.ts";
import { requestTeams, type TeamsApiDeps, type TeamsAuthSession } from "../teamsApi.ts";
import { isTeamsApiError } from "../teamsHttp.ts";
import { drawCompanyEmoji, nameCompanyEmoji } from "./teamsCompanyEmoji.ts";
import type { TeamsReplyQuote } from "./teamsReplyPlace.ts";
import { toTeamsContent } from "./teamsWritten.ts";

interface OutgoingTeamsMessage {
  readonly conversationId: string;
  readonly written: WrittenText;
  readonly companyEmojiKeys: ReadonlyMap<string, string>;
  readonly quote: TeamsReplyQuote | undefined;
  readonly pictures: Pick<Awaited<ReturnType<typeof uploadTeamsPictures>>, "ids" | "htmlByFileId">;
  /** The other files, as a message names them. */
  readonly fileCards: SharedFiles["cards"];
  readonly rootMessageId?: string | undefined;
  readonly clientMessageId: string;
}

function toRequestBody(session: TeamsAuthSession, message: OutgoingTeamsMessage) {
  const written = nameCompanyEmoji(linkAddresses(message.written), message.companyEmojiKeys.keys());
  const { content, mentions } = toTeamsContent(written, {
    chatId: message.conversationId,
    pictures: message.pictures.htmlByFileId,
    companyEmoji: drawCompanyEmoji(session, message.companyEmojiKeys),
  });
  return {
    content: `${message.quote?.html ?? ""}${content}`,
    messagetype: "RichText/Html",
    contenttype: "RichText/Html",
    amsreferences: message.pictures.ids,
    clientmessageid: message.clientMessageId,
    imdisplayname: session.displayName,
    properties: {
      importance: "",
      ...(mentions.length > 0 && { mentions: JSON.stringify(mentions) }),
      ...(message.fileCards.length > 0 && { files: JSON.stringify(message.fileCards) }),
      ...(message.quote && { qtdMsgs: message.quote.quotedMessages }),
    },
  };
}

/**
 * Posts one message in a conversation, naming the files that were put in place for it. Only when
 * Teams turned it down for its sign-in is it posted once more, as nothing was done with it then.
 */
export async function postTeamsMessage(
  session: TeamsAuthSession,
  message: OutgoingTeamsMessage,
  findRefusal: SendCheck,
  deps?: TeamsApiDeps,
): Promise<OutboxDeliveryOutcome> {
  const targetConv =
    message.rootMessageId !== undefined && message.rootMessageId.length > 0
      ? `${message.conversationId};messageid=${message.rootMessageId}`
      : message.conversationId;
  const url = `${session.chatService}/v1/users/ME/conversations/${encodeURIComponent(targetConv)}/messages`;
  const body = toRequestBody(session, message);
  let refusal: string | undefined;
  let isUnderWay = false;
  const beforeAttempt = () => {
    refusal = findRefusal();
    if (refusal !== undefined) throw new ChatUnsentError({ cause: refusal });
    isUnderWay = true;
  };
  const onTurnedDown = () => {
    isUnderWay = false;
  };
  try {
    const response = await requestTeams(
      session,
      { operation: "send", method: "POST", url, body, beforeAttempt, onTurnedDown },
      deps,
    );
    const answer = (await response.json()) as Record<string, unknown>;
    const arrival = answer["OriginalArrivalTime"];
    const sentMs = typeof arrival === "number" ? arrival : (deps?.nowMs?.() ?? Date.now());
    return { status: "confirmed", providerRef: `teams:${String(sentMs)}` };
  } catch (err) {
    if (refusal !== undefined) return { status: "failed", reason: refusal };
    if (!isUnderWay) return classifyUnsentError(err);
    return isTeamsApiError(err)
      ? classifyChatSendStatus(err.status, err.retryAfterMs)
      : classifyChatSendError(err);
  }
}
