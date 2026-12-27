import type { StoreDb } from "../../store/StoreDb.ts";
import type { ChatDriver } from "../chatDriver.ts";
import { ChatUnsentError } from "../chatSendFailure.ts";
import { requestTeams, type TeamsApiDeps, type TeamsAuthSession } from "./teamsApi.ts";
import { openTeamsMessage, teamsMessageUrl } from "./teamsEdit.ts";
import { setTeamsReaction } from "./teamsHistory.ts";
import { teamsEmojiToReactionKey } from "./teamsReactions.ts";

/** Deletes a message the person wrote, the way Teams does: it says that a message was deleted. */
async function deleteTeamsMessage(
  session: TeamsAuthSession,
  message: { readonly conversationId: string; readonly externalId: string },
  beforeAttempt: () => void,
  deps?: TeamsApiDeps,
): Promise<void> {
  const url = `${teamsMessageUrl(session, message)}?behavior=softDelete`;
  await requestTeams(session, { operation: "delete", method: "DELETE", url, beforeAttempt }, deps);
}

/** Changes messages that are in Teams already, as long as sending is on right before the request. */
export function createTeamsMessageChanger(
  store: StoreDb,
  openSession: () => Promise<TeamsAuthSession>,
  deps?: TeamsApiDeps,
): Pick<ChatDriver, "reactionKeyOf" | "setReaction" | "openForEditing" | "deleteMessage"> {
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
    openForEditing: async ({ externalId: conversationId }, message) => {
      const session = await signIn();
      return openTeamsMessage(session, { ...message, conversationId }, requireSending, deps);
    },
    deleteMessage: async ({ externalId: conversationId }, externalId) => {
      const session = await signIn();
      await deleteTeamsMessage(session, { conversationId, externalId }, requireSending, deps);
    },
  };
}
