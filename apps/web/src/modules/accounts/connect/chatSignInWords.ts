import type { ChatSourceId } from "@airdust/contracts";
import { CHAT_SOURCE_NAMES } from "@airdust/shared/accounts/chatSources";

import type { AccountSummary } from "../../../workspace/workspaceTypes.ts";

/** What the buttons and notes of an account in a chat app say. */
interface ChatSignInWords {
  /** On the button of an app that was never signed in to. */
  readonly first: string;
  readonly signIn: string;
  readonly signInTo: string;
  /** On the button of an account that is on and lost its access. */
  readonly retry: string;
  readonly retryWith: string;
  readonly signOut: string;
  readonly signOutOf: string;
  readonly busyLabel: string;
  readonly signedOut: string;
  /** What an account that is on needs before it can be read again. */
  readonly signInLost: string;
  readonly permissionLost: string;
  /** Shown while macOS may be asking for the sign-in. */
  readonly busyNote?: string | undefined;
}

const SIGN_IN: ChatSignInWords = {
  first: "Sign in",
  signIn: "Sign in",
  signInTo: "Sign in to",
  retry: "Sign in",
  retryWith: "Sign in to",
  signOut: "Sign out",
  signOutOf: "Sign out of",
  busyLabel: "Signing in",
  signedOut: "Not signed in",
  signInLost: "Not signed in",
  permissionLost: "Not signed in",
  busyNote: "If macOS asks, choose Always Allow",
};

/** Airdust reads what WhatsApp keeps on this Mac, so nobody signs in or out. */
const TURN_ON: ChatSignInWords = {
  first: "Add WhatsApp",
  signIn: "Turn on",
  signInTo: "Turn on",
  retry: "Try again",
  retryWith: "Try again with",
  signOut: "Turn off",
  signOutOf: "Turn off",
  busyLabel: "Adding",
  signedOut: "Off",
  signInLost: "Signed out in WhatsApp",
  permissionLost: "Needs Full Disk Access",
};

export const CHAT_SIGN_IN_WORDS: Readonly<Record<ChatSourceId, ChatSignInWords>> = {
  teams: SIGN_IN,
  slack: { ...SIGN_IN, first: "Add Slack" },
  whatsapp: TURN_ON,
};

/** What the person does in the app before Airdust can go on. */
export function describeSignInWait(
  source: ChatSourceId,
  name: string | undefined,
  hasOthers: boolean,
): string {
  const app = CHAT_SOURCE_NAMES[source];
  if (name === undefined || name === "") return `Sign in to ${app}. Airdust does the rest.`;
  const step = source === "teams" && hasOthers ? "Switch to" : "Sign in to";
  return `${step} ${name} in ${app}. Airdust does the rest.`;
}

/** Whether a chat account cannot be read until the person signs in or gives access. */
export function needsFreshSignIn({ freshness }: AccountSummary): boolean {
  return freshness === "reconnect_required" || freshness === "permission_required";
}

/** What a chat account that cannot be read says under its name. */
export function describeSignedOut(
  { enabled, freshness }: AccountSummary,
  words: ChatSignInWords,
): string {
  if (!enabled) return words.signedOut;
  return freshness === "permission_required" ? words.permissionLost : words.signInLost;
}

/** Signing in again also asks for the Keychain, but WhatsApp needs Full Disk Access instead. */
export function accountNeedsSignIn({ source, freshness }: AccountSummary): boolean {
  const isKeychainLocked = freshness === "permission_required" && source !== "whatsapp";
  return freshness === "reconnect_required" || isKeychainLocked;
}

/** Finds the account this Mac uses, one that is turned on before one that is not. */
export function findUsedAccount(
  accounts: ReadonlyArray<AccountSummary>,
): AccountSummary | undefined {
  const signedIn = accounts.filter((account) => !accountNeedsSignIn(account));
  return signedIn.find(({ enabled }) => enabled) ?? signedIn[0];
}
