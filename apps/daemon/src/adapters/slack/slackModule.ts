import type { AppOnThisMac, ChatAppModule } from "../appModule.ts";
import { emojiToShortcode, shortcodeToEmoji } from "../emojiShortcodes.ts";
import { saveThreadsRead } from "./slackDeepReads.ts";
import { fetchSlackEmojiPicture } from "./slackEmoji.ts";
import { SLACK_OWN_PRESENCE } from "./slackOwnPresence.ts";
import { detectSlackInstallFlavor, listSlackSignInFolders } from "./slackProfile.ts";
import { sendSlackOutboxRow } from "./slackSend.ts";
import {
  doesSlackKeyFit,
  readStoredSlackSignInTag,
  isSlackSessionUnlocked,
  lookForSlackSignIns,
  lockSlackSession,
  unlockSlackSession,
} from "./slackSessionReader.ts";
import { requireSlackLength } from "./slackWritten.ts";
import { listSlackJobs, lookForSlackNews, syncLiveSlackAsync } from "./syncSlack.ts";

function findSlackOnThisMac(): AppOnThisMac | undefined {
  const flavor = detectSlackInstallFlavor();
  if (flavor === undefined) return undefined;
  return {
    accountId: `slack:${flavor}:detected`,
    displayName: "Slack Desktop (unlock to sync)",
    address: "Local Slack Desktop cache",
    isPersonal: false,
  };
}

function toShownSlackEmoji(sign: string): string | undefined {
  const shortcode = emojiToShortcode(sign);
  return shortcode === undefined ? undefined : shortcodeToEmoji(shortcode);
}

export const slackModule: ChatAppModule = {
  id: "slack",
  signIn: {
    unlock: () => unlockSlackSession(),
    isUnlocked: isSlackSessionUnlocked,
    lock: lockSlackSession,
    lookAgain: lookForSlackSignIns,
    readStoredSignInTag: readStoredSlackSignInTag,
    doesKeyFit: doesSlackKeyFit,
    listFolders: listSlackSignInFolders,
    bundleId: "com.tinyspeck.slackmacgap",
    findOnThisMac: findSlackOnThisMac,
  },
  listJobs: (store) => listSlackJobs(store),
  sync: (store, onChanged) => syncLiveSlackAsync(store, onChanged),
  lookForNews: lookForSlackNews,
  outbox: {
    gapMs: 1000,
    deliver: (store, message, findRefusal) => sendSlackOutboxRow(store, message, findRefusal),
  },
  ownPresence: SLACK_OWN_PRESENCE,
  requireLength: ({ written }) => {
    if (written !== undefined) requireSlackLength(written);
  },
  reactions: {
    canUse: (emoji) => emojiToShortcode(emoji) !== undefined,
    toShown: toShownSlackEmoji,
  },
  fetchPublicEmojiPicture: fetchSlackEmojiPicture,
  noteTrimmed: saveThreadsRead,
};
