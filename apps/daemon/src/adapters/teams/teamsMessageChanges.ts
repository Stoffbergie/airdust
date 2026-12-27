import type { StoreDb } from "../../store/StoreDb.ts";
import type { ChatDriver } from "../chatDriver.ts";
import { ChatUnsentError } from "../chatSendFailure.ts";
import { requestTeams, type TeamsApiDeps, type TeamsAuthSession } from "./teamsApi.ts";
import { setTeamsReaction } from "./teamsHistory.ts";
import { teamsEmojiToReactionKey } from "./teamsReactions.ts";

/**
 * Names a message in a Teams conversation. Teams sends a reply to the address of its thread, but
 * changes one at the address of the channel.
 */
interface TeamsMessageRef {
  readonly conversationId: string;
  readonly externalId: string;
}

function messageUrl(session: TeamsAuthSession, message: TeamsMessageRef): string {
  const conversation = encodeURIComponent(message.conversationId);
  return `${session.chatService}/v1/users/ME/conversations/${conversation}/messages/${encodeURIComponent(message.externalId)}`;
}

/** Deletes a message the person wrote, the way Teams does: it says that a message was deleted. */
async function deleteTeamsMessage(
  session: TeamsAuthSession,
  message: TeamsMessageRef,
  beforeAttempt: () => void,
  deps?: TeamsApiDeps,
): Promise<void> {
  const url = `${messageUrl(session, message)}?behavior=softDelete`;
  await requestTeams(session, { operation: "delete", method: "DELETE", url, beforeAttempt }, deps);
}

/** Changes messages that are in Teams already, as long as sending is on right before the request. */
export function createTeamsMessageChanger(
  store: StoreDb,
  openSession: () => Promise<TeamsAuthSession>,
  deps?: TeamsApiDeps,
): Pick<ChatDriver, "reactionKeyOf" | "setReaction" | "deleteMessage"> {
  const requireSending = () => {
    if (!store.allowSend) throw new Error("Sending was turned off.");
  };
  const signIn = () =>
    openSession().catch((cause: unknown) => {
      throw new ChatUnsentError({ cause });
    });
  return {
    reactionKeyOf: teamsEmojiToReactionKey,
    setReaction: async ({ externalId: conversationId }, externalId, reaction) => {
      const session = await signIn();
      requireSending();
      await setTeamsReaction(session, { conversationId, externalId }, reaction, deps);
    },
    deleteMessage: async ({ externalId: conversationId }, externalId) => {
      const session = await signIn();
      await deleteTeamsMessage(session, { conversationId, externalId }, requireSending, deps);
    },
  };
}
