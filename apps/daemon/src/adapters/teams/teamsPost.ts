// @effect-diagnostics globalFetch:off globalDate:off
import type { WrittenText } from "@airdust/contracts";
import { linkAddresses } from "@airdust/shared/writtenText";

import type { OutboxDeliveryOutcome } from "../../outbox/outboxPolicy.ts";
import { classifyChatSendStatus } from "../chatSendFailure.ts";
import { TEAMS_USER_AGENT, type TeamsApiDeps, type TeamsAuthSession } from "./teamsApi.ts";
import { drawCompanyEmoji, nameCompanyEmoji } from "./teamsCompanyEmoji.ts";
import { pinnedTeamsFetch } from "./teamsHttp.ts";
import type { uploadTeamsPictures } from "./teamsPictures.ts";
import type { TeamsReplyQuote } from "./teamsReplyPlace.ts";
import type { SharedFiles } from "./teamsSharedFiles.ts";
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

/** Posts one message in a conversation, naming the files that were put in place for it. */
export async function postTeamsMessage(
  session: TeamsAuthSession,
  message: OutgoingTeamsMessage,
  deps?: TeamsApiDeps,
): Promise<OutboxDeliveryOutcome> {
  const targetConv =
    message.rootMessageId !== undefined && message.rootMessageId.length > 0
      ? `${message.conversationId};messageid=${message.rootMessageId}`
      : message.conversationId;
  const url = `${session.chatService}/v1/users/ME/conversations/${encodeURIComponent(targetConv)}/messages`;
  const written = nameCompanyEmoji(linkAddresses(message.written), message.companyEmojiKeys.keys());
  const { content, mentions } = toTeamsContent(written, {
    chatId: message.conversationId,
    pictures: message.pictures.htmlByFileId,
    companyEmoji: drawCompanyEmoji(session, message.companyEmojiKeys),
  });
  const response = await pinnedTeamsFetch(
    url,
    {
      method: "POST",
      headers: {
        Authentication: `skypetoken=${session.skypeToken}`,
        "Content-Type": "application/json",
        "User-Agent": TEAMS_USER_AGENT,
      },
      body: JSON.stringify({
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
      }),
    },
    deps?.fetchImpl ?? fetch,
  );
  if (!response.ok) return classifyChatSendStatus(response.status);
  const body = (await response.json()) as Record<string, unknown>;
  const arrival =
    typeof body["OriginalArrivalTime"] === "number"
      ? body["OriginalArrivalTime"]
      : (deps?.nowMs?.() ?? Date.now());
  return { status: "confirmed", providerRef: `teams:${String(arrival)}` };
}
