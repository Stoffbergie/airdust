// @effect-diagnostics nodeBuiltinImport:off
import * as NodePath from "node:path";

import type { AppOnThisMac, AppSignIn } from "../../appModule.ts";
import { clearTeamsApiSessions } from "../teamsApi.ts";
import { TEAMS_BUNDLE_ID } from "./teamsApp.ts";
import {
  DEFAULT_TEAMS_COOKIES,
  readStoredTeamsSignInTag,
  hasTeamsLocalProfile,
} from "./teamsCookies.ts";
import {
  isTeamsRenewalExpected,
  isTeamsSignInComing,
  renewTeamsSignInNow,
  renewTeamsSignIns,
} from "./teamsSignInRenewal.ts";
import { parseTeamsAccountId } from "./tokenCrypto.ts";
import {
  doesTeamsKeyFit,
  getUnlockedTeamsAuthToken,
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

function canUseTeamsAccount(accountId: string): boolean {
  const identity = parseTeamsAccountId(accountId);
  if (identity === undefined) return false;
  return getUnlockedTeamsAuthToken(identity.tenantId, identity.oid) !== undefined;
}

export const TEAMS_SIGN_IN: AppSignIn = {
  unlock: () => unlockTeamsSession(),
  isUnlocked: isTeamsSessionUnlocked,
  lock: lockTeams,
  lookAgain: () => Promise.resolve(),
  doesKeyFit: doesTeamsKeyFit,
  readStoredSignInTag: readStoredTeamsSignInTag,
  canUse: canUseTeamsAccount,
  isRenewalExpected: isTeamsRenewalExpected,
  isComing: isTeamsSignInComing,
  renew: renewTeamsSignIns,
  renewNow: renewTeamsSignInNow,
  listFolders: () => [NodePath.dirname(DEFAULT_TEAMS_COOKIES)],
  bundleId: TEAMS_BUNDLE_ID,
  findOnThisMac: findTeamsOnThisMac,
};
