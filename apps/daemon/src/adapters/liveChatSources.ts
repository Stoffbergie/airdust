import {
  isSlackSessionUnlocked,
  lockSlackSession,
  unlockSlackSession,
} from "./slack/slackSessionReader.ts";
import { listSlackJobs, syncLiveSlackAsync } from "./slack/syncSlack.ts";
import { listTeamsJobs, syncLiveTeamsAsync } from "./teams/syncTeams.ts";
import { clearTeamsApiSessions } from "./teams/teamsApi.ts";
import {
  isTeamsSessionUnlocked,
  lockTeamsSession,
  unlockTeamsSession,
} from "./teams/tokenStore.ts";
import {
  isWhatsAppUnlocked,
  listWhatsAppJobs,
  lockWhatsApp,
  syncLiveWhatsApp,
  unlockWhatsApp,
} from "./whatsapp/syncWhatsapp.ts";

/** How the sign-ins of each chat app are read, forgotten and synced. */
export const SOURCES = {
  teams: {
    unlock: () => unlockTeamsSession(),
    isUnlocked: isTeamsSessionUnlocked,
    lock: () => {
      clearTeamsApiSessions();
      lockTeamsSession();
    },
    listJobs: listTeamsJobs,
    sync: syncLiveTeamsAsync,
  },
  slack: {
    unlock: () => unlockSlackSession(),
    isUnlocked: isSlackSessionUnlocked,
    lock: lockSlackSession,
    listJobs: listSlackJobs,
    sync: syncLiveSlackAsync,
  },
  whatsapp: {
    unlock: unlockWhatsApp,
    isUnlocked: isWhatsAppUnlocked,
    lock: lockWhatsApp,
    listJobs: listWhatsAppJobs,
    sync: syncLiveWhatsApp,
  },
};
