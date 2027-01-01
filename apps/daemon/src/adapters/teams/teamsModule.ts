import type { AppRpcHandler, ChatAppModule } from "../appModule.ts";
import { askBusyTimes } from "./busyTimesRpc.ts";
import { callHost } from "./calls/CallHost.ts";
import { CALL_RPC_HANDLERS } from "./calls/callRpcHandlers.ts";
import { canCallPerson } from "./calls/OutgoingCall.ts";
import { listTeamsJobs, syncLiveTeamsAsync } from "./syncTeams.ts";
import { isKeptByTeams } from "./teamsMedia.ts";
import { TEAMS_MEETINGS } from "./teamsMeetings.ts";
import { hearTeamsNews } from "./teamsNewsLines.ts";
import { TEAMS_OWN_PRESENCE } from "./teamsOwnPresence.ts";
import {
  listTeamsReactionEmoji,
  teamsEmojiToReactionKey,
  teamsReactionKeyToEmoji,
} from "./teamsReactions.ts";
import { sendTeamsOutboxRow } from "./teamsSend.ts";
import { TEAMS_SIGN_IN } from "./teamsSignIn.ts";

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
  keepsFile: isKeptByTeams,
};
