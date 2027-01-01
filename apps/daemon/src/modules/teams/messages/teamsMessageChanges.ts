import type { StoreDb } from "../../../store/StoreDb.ts";
import { ChatUnsentError, requireSendingOn } from "../../chat/messages/chatSendFailure.ts";
import type { ChatDriver } from "../../chat/sync/chatDriver.ts";
import { requestTeams, type TeamsApiDeps, type TeamsAuthSession } from "../teamsApi.ts";
import { readCompanyEmojiKeys } from "./teamsCompanyEmoji.ts";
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

/** Changes messages that are in Teams already. */
export function createTeamsMessageChanger(
  store: StoreDb,
  accountId: string,
  openSession: () => Promise<TeamsAuthSession>,
  deps?: TeamsApiDeps,
): Pick<ChatDriver, "reactionKeyOf" | "setReaction" | "openForEditing" | "deleteMessage"> {
  const signIn = () =>
    openSession().catch((cause: unknown) => {
      throw new ChatUnsentError({ cause });
    });
  return {
    reactionKeyOf: (emoji) =>
      teamsEmojiToReactionKey(emoji) ??
      readCompanyEmojiKeys(store, accountId).get(emoji.replace(/^:|:$/g, "")),
    setReaction: async ({ externalId: conversationId }, externalId, reaction) => {
      const session = await signIn();
      requireSendingOn(store);
      await setTeamsReaction(session, { conversationId, externalId }, reaction, deps);
    },
    openForEditing: async ({ externalId: conversationId }, message, beforeAttempt) => {
      const session = await signIn();
      const companyEmojiKeys = readCompanyEmojiKeys(store, accountId);
      const opened = { ...message, conversationId, companyEmojiKeys };
      return openTeamsMessage(session, opened, beforeAttempt, deps);
    },
    deleteMessage: async ({ externalId: conversationId }, externalId, beforeAttempt) => {
      const session = await signIn();
      await deleteTeamsMessage(session, { conversationId, externalId }, beforeAttempt, deps);
    },
  };
}
