// @effect-diagnostics globalDate:off
import {
  type ChromiumCookieKeys,
  clearChromiumCookieKeys,
  deriveChromiumCookieKeys,
} from "../../../mac/chromiumCookies.ts";
import { tagLockedValues } from "../../../mac/lockedValues.ts";
import {
  type ChatProblemKind,
  classifyChatProblem,
  isConnectionLost,
  readRetryAfterMs,
} from "../../chat/sync/chatProblem.ts";
import {
  clearSlackApiCaches,
  type SlackApiDeps,
  slackAuthTest,
  type SlackWorkspaceSession,
} from "../slackApi.ts";
import { readSlackSafeStorageKeychain } from "./slackKeychain.ts";
import { extractSlackLocalStorageData } from "./slackLocalStorage.ts";
import {
  extractSlackDCookies,
  listLockedSlackDCookies,
  readSlackProfileTag,
  resolveSlackInstall,
  type SlackInstallFlavor,
} from "./slackProfile.ts";

export { type SlackWorkspaceSession };

const KEYCHAIN_DENIED_ERROR =
  "Keychain access was not granted. Click Allow when macOS prompts for Slack.";
const RESCAN_INTERVAL_MS = 5 * 60_000;
const RESCAN_AFTER_SIGN_OUT_MS = 30_000;

interface UnlockedSlackProfile {
  readonly root: string;
  readonly cookieKeys: ChromiumCookieKeys;
  readonly apiDeps: SlackApiDeps | undefined;
  readonly sessions: Map<string, SlackWorkspaceSession>;
  readonly triedCredentials: Set<string>;
  readonly checkedCredentials: Set<string>;
  isScanning: boolean;
  scannedAtMs: number;
  scannedTag: string;
  askedToWaitUntilMs: number;
  wasUnreachable: boolean;
  isSilent: boolean;
  readonly signedOutIds: Set<string>;
}

let unlockedProfile: UnlockedSlackProfile | null = null;

/** Injectable dependencies for testing Slack Desktop local unlock without macOS Keychain. */
export interface SlackSessionReaderDeps {
  readonly slackRoot?: string | undefined;
  readonly readSafeStoragePassword?: (() => Promise<Buffer>) | undefined;
  readonly apiDeps?: SlackApiDeps | undefined;
}

/** Outcome of asking macOS for the Slack Desktop sign-ins. */
export interface SlackUnlockResult {
  readonly ok: boolean;
  readonly workspaces: ReadonlyArray<SlackWorkspaceSession>;
  readonly problem?: ChatProblemKind | undefined;
  readonly error?: string | undefined;
}

/** Reports whether Slack Desktop sign-ins can be read without asking macOS again. */
export function isSlackSessionUnlocked(): boolean {
  return unlockedProfile !== null;
}

/** Clears all memory-only Slack workspace tokens and cached API lookups. */
export function lockSlackSession(): void {
  if (unlockedProfile !== null) clearChromiumCookieKeys(unlockedProfile.cookieKeys);
  unlockedProfile = null;
  clearSlackApiCaches();
}

/** Lists validated, memory-only Slack workspace sessions. */
export function listUnlockedSlackSessions(): ReadonlyArray<SlackWorkspaceSession> {
  return [...(unlockedProfile?.sessions.values() ?? [])];
}

/** Returns the memory-only Slack session strictly matching `accountId` (`slack:<team>:<user>`). */
export function getUnlockedSlackSession(accountId: string): SlackWorkspaceSession | undefined {
  return unlockedProfile?.sessions.get(accountId);
}

/** Forgets a session Slack no longer accepts, so a new sign-in is looked for soon. */
export function dropSlackSession(session: SlackWorkspaceSession): void {
  if (unlockedProfile?.sessions.get(session.accountId) !== session) return;
  unlockedProfile.sessions.delete(session.accountId);
  unlockedProfile.signedOutIds.add(session.accountId);
  unlockedProfile.scannedTag = "";
}

/** Why a workspace has no session: Slack did not answer yet, or no longer accepts the sign-in. */
export function readMissingSlackSessionProblem(accountId = ""): ChatProblemKind {
  if (unlockedProfile?.signedOutIds.has(accountId) === true) return "signed_out";
  return unlockedProfile?.wasUnreachable === true ? "unreachable" : "signed_out";
}

/** Whether no connection to Slack could be made when the sign-ins were last looked at. */
export function isSlackSilent(): boolean {
  return unlockedProfile?.isSilent === true;
}

async function loadSlackSafeStoragePassword(
  flavor: SlackInstallFlavor,
  deps?: SlackSessionReaderDeps,
): Promise<
  | { readonly ok: true; readonly password: Buffer }
  | { readonly ok: false; readonly problem: ChatProblemKind; readonly error: string }
> {
  if (deps?.readSafeStoragePassword !== undefined) {
    try {
      return { ok: true, password: await deps.readSafeStoragePassword() };
    } catch {
      return { ok: false, problem: "denied", error: KEYCHAIN_DENIED_ERROR };
    }
  }
  const result = await readSlackSafeStorageKeychain(flavor);
  if (result.ok) return result;
  if (result.reason === "not_found") {
    return {
      ok: false,
      problem: "signed_out",
      error:
        "Slack Safe Storage entry was not found in macOS Keychain. Open Slack Desktop and sign in first.",
    };
  }
  return { ok: false, problem: "denied", error: KEYCHAIN_DENIED_ERROR };
}

function attachEnterpriseHints(
  session: SlackWorkspaceSession,
  enterpriseTeamHints: ReadonlyMap<string, ReadonlyArray<string>>,
): SlackWorkspaceSession {
  const enterpriseId =
    session.enterpriseId ?? (session.teamId.startsWith("E") ? session.teamId : undefined);
  if (enterpriseId === undefined) return session;
  const hints = enterpriseTeamHints.get(enterpriseId);
  if (hints === undefined || hints.length === 0) return session;
  return { ...session, enterpriseTeamIds: hints };
}

/** Any sign-in that was not there before can be the one of a workspace that was signed out. */
function noteTriedCredentials(profile: UnlockedSlackProfile, credentials: string): void {
  if (!profile.triedCredentials.has(credentials)) profile.signedOutIds.clear();
  profile.triedCredentials.add(credentials);
}

async function validateOneToken(
  profile: UnlockedSlackProfile,
  token: string,
  dCookies: ReadonlyArray<string>,
): Promise<SlackWorkspaceSession | "silent" | "unreachable" | undefined> {
  for (const dCookie of dCookies) {
    const credentials = `${token} ${dCookie}`;
    if (profile.checkedCredentials.has(credentials)) continue;
    noteTriedCredentials(profile, credentials);
    if (Date.now() < profile.askedToWaitUntilMs) return "unreachable";
    try {
      const session = await slackAuthTest(token, dCookie, profile.apiDeps);
      profile.checkedCredentials.add(credentials);
      if (session !== undefined) return session;
    } catch (err) {
      if (classifyChatProblem(err) === "rate_limited") {
        const untilMs = Date.now() + readRetryAfterMs(err);
        profile.askedToWaitUntilMs = Math.max(profile.askedToWaitUntilMs, untilMs);
      }
      return isConnectionLost(err) ? "silent" : "unreachable";
    }
  }
  return undefined;
}

async function scanSlackProfile(profile: UnlockedSlackProfile): Promise<void> {
  profile.scannedAtMs = Date.now();
  profile.scannedTag = readSlackProfileTag(profile.root);
  const dCookies = extractSlackDCookies(profile.root, profile.cookieKeys);
  const { tokens, enterpriseTeamHints } = extractSlackLocalStorageData(profile.root);
  const found = new Set<string>();
  let isUnreachable = false;
  const sessions = [...profile.sessions.values()];
  const withOldCookie = sessions.filter(({ dCookie }) => !dCookies.includes(dCookie));
  const knownTokens = new Set(
    sessions.filter(({ dCookie }) => dCookies.includes(dCookie)).map((it) => it.xoxcToken),
  );
  const checkedSessions = await Promise.all(
    tokens
      .filter((token) => !knownTokens.has(token))
      .map((token) => validateOneToken(profile, token, dCookies)),
  );
  for (const session of checkedSessions) {
    if (typeof session === "string") isUnreachable = true;
    if (session === undefined || typeof session === "string" || found.has(session.accountId))
      continue;
    found.add(session.accountId);
    profile.sessions.set(session.accountId, attachEnterpriseHints(session, enterpriseTeamHints));
  }
  const couldReadCookies = dCookies.length > 0;
  if (couldReadCookies && !isUnreachable) {
    withOldCookie
      .filter(({ accountId }) => !found.has(accountId))
      .forEach((session) => dropSlackSession(session));
  }
  profile.wasUnreachable = isUnreachable;
  profile.isSilent = checkedSessions.includes("silent");
}

/**
 * Looks for workspaces the person signed in to again, or added, since Slack was unlocked. Runs next
 * to the sync, so a workspace that does not answer never holds up the others.
 */
export function refreshSlackSessions(): void {
  const profile = unlockedProfile;
  if (profile === null || profile.isScanning || Date.now() < profile.askedToWaitUntilMs) return;
  if (!profile.wasUnreachable) {
    const intervalMs =
      profile.signedOutIds.size > 0 ? RESCAN_AFTER_SIGN_OUT_MS : RESCAN_INTERVAL_MS;
    if (Date.now() - profile.scannedAtMs < intervalMs) return;
    if (readSlackProfileTag(profile.root) === profile.scannedTag) return;
  }
  void rescanSlackProfile(profile);
}

function rescanSlackProfile(profile: UnlockedSlackProfile): Promise<void> {
  profile.isScanning = true;
  return scanSlackProfile(profile)
    .catch(() => undefined)
    .finally(() => {
      profile.isScanning = false;
    });
}

/** Whether the key that was read still opens what Slack stores. */
export function doesSlackKeyFit(): boolean {
  if (unlockedProfile === null) return false;
  const { root, cookieKeys } = unlockedProfile;
  return (
    listLockedSlackDCookies(root).length === 0 || extractSlackDCookies(root, cookieKeys).length > 0
  );
}

/** Tells the sign-ins Slack stores apart from earlier ones without its key. */
export function readStoredSlackSignInTag(): string {
  const install = resolveSlackInstall();
  return install === undefined ? "" : tagLockedValues(listLockedSlackDCookies(install.root));
}

/** Looks at once for sign-ins Slack wrote since the last look, for somebody who waits for one. */
export async function lookForSlackSignIns(): Promise<void> {
  const profile = unlockedProfile;
  if (profile === null || profile.isScanning || Date.now() < profile.askedToWaitUntilMs) return;
  const isKnown = readSlackProfileTag(profile.root) === profile.scannedTag;
  if (!isKnown || profile.wasUnreachable) await rescanSlackProfile(profile);
}

function describeMissingSessions(profile: UnlockedSlackProfile): SlackUnlockResult {
  if (profile.wasUnreachable) {
    return {
      ok: false,
      workspaces: [],
      problem: "unreachable",
      error: "Slack could not be reached. Airdust keeps trying.",
    };
  }
  return {
    ok: false,
    workspaces: [],
    problem: "signed_out",
    error: "No active Slack workspaces were found. Sign in to Slack Desktop and try again.",
  };
}

/**
 * Reads the Slack Desktop key from the Keychain, which may make macOS ask, then decrypts the `d`
 * cookie and `xoxc-` tokens strictly in memory and validates each workspace via `auth.test`.
 */
export async function unlockSlackSession(
  deps?: SlackSessionReaderDeps,
): Promise<SlackUnlockResult> {
  const install = resolveSlackInstall(deps?.slackRoot);
  if (install === undefined) {
    return {
      ok: false,
      workspaces: [],
      problem: "signed_out",
      error: "Slack Desktop profile was not found on this Mac.",
    };
  }
  if (process.platform !== "darwin" && deps?.readSafeStoragePassword === undefined) {
    return {
      ok: false,
      workspaces: [],
      problem: "denied",
      error: "Live Slack Desktop session unlock is only available on macOS.",
    };
  }
  const passwordResult = await loadSlackSafeStoragePassword(install.flavor, deps);
  if (!passwordResult.ok) return { ...passwordResult, workspaces: [] };
  const profile: UnlockedSlackProfile = {
    root: install.root,
    cookieKeys: deriveChromiumCookieKeys(passwordResult.password),
    apiDeps: deps?.apiDeps,
    sessions: new Map(),
    triedCredentials: new Set(),
    checkedCredentials: new Set(),
    isScanning: false,
    scannedAtMs: 0,
    scannedTag: "",
    askedToWaitUntilMs: 0,
    wasUnreachable: false,
    isSilent: false,
    signedOutIds: new Set(),
  };
  passwordResult.password.fill(0);
  await scanSlackProfile(profile);
  lockSlackSession();
  unlockedProfile = profile;
  const workspaces = listUnlockedSlackSessions();
  return workspaces.length > 0 ? { ok: true, workspaces } : describeMissingSessions(profile);
}
