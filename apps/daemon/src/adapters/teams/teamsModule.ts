import type { AppOnThisMac, ChatAppModule } from "../appModule.ts";
import { listTeamsJobs, syncLiveTeamsAsync } from "./syncTeams.ts";
import { clearTeamsApiSessions } from "./teamsApi.ts";
import { TEAMS_OWN_PRESENCE } from "./teamsOwnPresence.ts";
import { teamsEmojiToReactionKey, teamsReactionKeyToEmoji } from "./teamsReactions.ts";
import {
  hasTeamsLocalProfile,
  isTeamsSessionUnlocked,
  lockTeamsSession,
  unlockTeamsSession,
} from "./tokenStore.ts";

function findTeamsOnThisMac(): AppOnThisMac | undefined {
  if (!hasTeamsLocalProfile()) return undefined;
  return {
    accountId: "teams:local:detected",
    displayName: "Microsoft Teams (unlock to sync)",
    address: "Local Teams 2 cache",
    isPersonal: false,
  };
}

function lockTeams(): void {
  clearTeamsApiSessions();
  lockTeamsSession();
}

const COMPANY_EMOJI_RE = /^:[^:\s]+:$/;

function toShownTeamsEmoji(sign: string): string | undefined {
  const key = teamsEmojiToReactionKey(sign);
  return key === undefined ? undefined : teamsReactionKeyToEmoji(key);
}

export const teamsModule: ChatAppModule = {
  id: "teams",
  signIn: {
    unlock: () => unlockTeamsSession(),
    isUnlocked: isTeamsSessionUnlocked,
    lock: lockTeams,
    findOnThisMac: findTeamsOnThisMac,
  },
  listJobs: (store) => listTeamsJobs(store),
  sync: (store, onChanged) => syncLiveTeamsAsync(store, onChanged),
  ownPresence: TEAMS_OWN_PRESENCE,
  reactions: {
    canUse: (emoji) => COMPANY_EMOJI_RE.test(emoji) || teamsEmojiToReactionKey(emoji) !== undefined,
    toShown: toShownTeamsEmoji,
    isOwnEmojiFirst: true,
  },
};
