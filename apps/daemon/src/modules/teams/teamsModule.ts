import type { AppRpcHandler, ChatAppModule } from "../appModule.ts";
import { callHost } from "./calls/CallHost.ts";
import { CALL_RPC_HANDLERS } from "./calls/callRpcHandlers.ts";
import { canCallPerson } from "./calls/OutgoingCall.ts";
import { isKeptByTeams } from "./files/teamsMedia.ts";
import { askBusyTimes } from "./meetings/busyTimesRpc.ts";
import { TEAMS_MEETINGS } from "./meetings/teamsMeetings.ts";
import {
  listTeamsReactionEmoji,
  teamsEmojiToReactionKey,
  teamsReactionKeyToEmoji,
} from "./messages/teamsReactions.ts";
import { sendTeamsOutboxRow } from "./messages/teamsSend.ts";
import { TEAMS_OWN_PRESENCE } from "./people/teamsOwnPresence.ts";
import { TEAMS_SIGN_IN } from "./signIn/teamsSignIn.ts";
import { listTeamsJobs, syncLiveTeamsAsync } from "./syncTeams.ts";
import { hearTeamsNews } from "./teamsNewsLines.ts";

const TEAMS_RPC_HANDLERS: Readonly<Record<string, AppRpcHandler>> = {
  ...CALL_RPC_HANDLERS,
  "meetings.listBusyTimes": askBusyTimes,
  "chat.listTeamsReactionEmoji": () => listTeamsReactionEmoji(),
};

const COMPANY_EMOJI_RE = /^:[^:\s]+:$/;

function toShownTeamsEmoji(sign: string): string | undefined {
  const key = teamsEmojiToReactionKey(sign);
  return key === undefined ? undefined : teamsReactionKeyToEmoji(key);
}

export const teamsModule: ChatAppModule = {
  id: "teams",
  signIn: TEAMS_SIGN_IN,
  listJobs: (store) => listTeamsJobs(store),
  sync: (store, onChanged) => syncLiveTeamsAsync(store, onChanged),
  outbox: {
    gapMs: 300,
    deliver: (store, message, findRefusal) => sendTeamsOutboxRow(store, message, findRefusal),
  },
  ownPresence: TEAMS_OWN_PRESENCE,
  reactions: {
    canUse: (emoji) => COMPANY_EMOJI_RE.test(emoji) || teamsEmojiToReactionKey(emoji) !== undefined,
    toShown: toShownTeamsEmoji,
    isOwnEmojiFirst: true,
    readKey: teamsReactionKeyToEmoji,
  },
  hearNews: hearTeamsNews,
  meetings: TEAMS_MEETINGS,
  calls: {
    canCall: canCallPerson,
    open: (req, res, callId) => callHost.open(req, res, callId),
    stop: () => callHost.stop(),
  },
  rpcHandlers: TEAMS_RPC_HANDLERS,
  canQuoteForAgent: () => true,
  keepsFile: isKeptByTeams,
};
