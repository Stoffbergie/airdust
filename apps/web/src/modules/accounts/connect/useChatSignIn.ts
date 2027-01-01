import { useSyncExternalStore } from "react";

import type { ChatSourceId } from "@airdust/contracts";
import { CHAT_SOURCE_NAMES } from "@airdust/shared/accounts/chatSources";

import { describeFailure } from "../../../window/notices.ts";
import type { useAirdustWorkspace } from "../../../workspace/useAirdustWorkspace.ts";
import { setSourceOn } from "../sourceSettings.ts";
import {
  type ChatSignInOutcome,
  openChatApp,
  requestChatSignIn,
  stopWaitingForChatSignIn,
  waitForChatSignIn,
} from "./chatSignInRequests.ts";

interface ActiveSignInAttempt {
  readonly key: string;
  /** Waiting is for the person to do something in the app itself. */
  readonly phase: "signing_in" | "waiting";
  /** Whether the app is signed in to other accounts. */
  readonly hasOthers: boolean;
}

interface SignInState {
  readonly attempt?: ActiveSignInAttempt | undefined;
  /** Why the last try for an account ended, shown where that account still needs a sign-in. */
  readonly failure?:
    | {
        readonly key: string;
        readonly reason: string;
        /** The accounts that were turned on when none was named. */
        readonly accountIds?: ReadonlyArray<string> | undefined;
      }
    | undefined;
}

/** A sign-in that goes on by itself once the person did their part in the app. */
export interface ChatSignInWait {
  /** Whether the app is signed in to other accounts. */
  readonly hasOthers: boolean;
  readonly onOpenApp: () => void;
  readonly onCancel: () => void;
}

const IDLE: SignInState = {};
const GIVE_UP_AFTER_MS = 10 * 60_000;
const REFUSAL_SHOWN_MS = 2 * 60_000;
const sourceCancelGen = new Map<string, number>();
const accountCancelGen = new Map<string, number>();
const signInStates = new Map<ChatSourceId, SignInState>();
const signInListeners = new Set<() => void>();

function subscribeSignIn(listener: () => void): () => void {
  signInListeners.add(listener);
  return () => signInListeners.delete(listener);
}

function readSignInState(source: ChatSourceId): SignInState {
  return signInStates.get(source) ?? IDLE;
}

function setSignInState(source: ChatSourceId, state: SignInState): void {
  signInStates.set(source, state);
  for (const listener of signInListeners) listener();
}

/** Cancels any in-flight sign-in for a chat source when the user turns that source off. */
export function cancelChatSignInSource(source: ChatSourceId): void {
  sourceCancelGen.set(source, (sourceCancelGen.get(source) ?? 0) + 1);
  const state = readSignInState(source);
  if (state === IDLE) return;
  if (state.attempt?.phase === "waiting") stopWaitingForChatSignIn(source);
  setSignInState(source, IDLE);
}

/** Asks the app for the sign-in, and again each time the person did something about it there. */
async function findSignIn(
  source: ChatSourceId,
  accountId: string | undefined,
  isWanted: () => boolean,
): Promise<ChatSignInOutcome | undefined> {
  const key = accountId ?? "";
  const giveUpAtMs = performance.now() + GIVE_UP_AFTER_MS;
  const isStillWanted = () => isWanted() && performance.now() < giveUpAtMs;
  let outcome = await requestChatSignIn(source, accountId);
  while (outcome.kind === "missing" && isStillWanted()) {
    const { hasOthers } = outcome;
    setSignInState(source, { attempt: { key, phase: "waiting", hasOthers } });
    const isFound = await waitForChatSignIn(source, accountId, isStillWanted);
    if (!isFound || !isWanted()) return undefined;
    setSignInState(source, { attempt: { key, phase: "signing_in", hasOthers } });
    outcome = await requestChatSignIn(source, accountId);
  }
  return outcome;
}

/** Turns on what was asked for, and lists the accounts that are to be read now. */
async function enableSignedInChatAccounts(options: {
  readonly ws: ReturnType<typeof useAirdustWorkspace>;
  readonly source: ChatSourceId;
  readonly accountId: string | undefined;
  readonly signedInIds: ReadonlyArray<string> | undefined;
  readonly isCancelled: (id: string) => boolean;
}): Promise<ReadonlyArray<string>> {
  const { ws, source, accountId, signedInIds, isCancelled } = options;
  if (isCancelled(accountId ?? "")) return [];
  if (accountId !== undefined) {
    await ws.updateAccount({ accountId, enabled: true });
    return [accountId];
  }
  if (signedInIds !== undefined) {
    const signedInSet = new Set(signedInIds);
    const alreadyOn = ws.accounts.filter(
      (account) => account.enabled && signedInSet.has(account.id),
    );
    if (alreadyOn.length > 0) return alreadyOn.map((account) => account.id);
    const config = ws.sourceConfigs?.[source];
    const rememberedOff = (config?.offAccountIds ?? []).filter((id) => signedInSet.has(id));
    const lastId = config?.lastOnAccountId;
    let picked = signedInIds;
    if (rememberedOff.length > 0) picked = rememberedOff;
    else if (lastId !== undefined && signedInSet.has(lastId)) picked = [lastId];
    const toEnable = picked.filter((id) => !isCancelled("") && !isCancelled(id));
    await Promise.all(toEnable.map((id) => ws.updateAccount({ accountId: id, enabled: true })));
    return toEnable;
  }
  const isRead = ws.accounts.some((account) => account.source === source && account.enabled);
  if (!isRead) await setSourceOn(source, true);
  return [];
}

/**
 * Has an account say that its app turned the new sign-in down, which is only seen when it needs
 * another one. That shows at the first read, so the reason is forgotten soon after.
 */
function noteRefusal(source: ChatSourceId, key: string, accountIds: ReadonlyArray<string>): void {
  const app = CHAT_SOURCE_NAMES[source];
  const reason = `${app} did not accept the sign-in. Open ${app} and try again.`;
  const state: SignInState = { failure: { key, reason, accountIds } };
  setSignInState(source, state);
  window.setTimeout(() => {
    if (readSignInState(source) === state) setSignInState(source, IDLE);
  }, REFUSAL_SHOWN_MS);
}

/** Signs in to an account, or to all that are there, and turns on what was asked for. */
async function runSignIn(
  ws: ReturnType<typeof useAirdustWorkspace>,
  source: ChatSourceId,
  accountId: string | undefined,
): Promise<void> {
  const key = accountId ?? "";
  const startGen = sourceCancelGen.get(source) ?? 0;
  const startAccountGens = new Map(accountCancelGen);
  const isCancelled = (id: string) =>
    (sourceCancelGen.get(source) ?? 0) !== startGen ||
    (id !== "" && (accountCancelGen.get(id) ?? 0) !== (startAccountGens.get(id) ?? 0));
  const fail = (reason: string) => {
    if (!isCancelled(key)) setSignInState(source, { failure: { key, reason } });
  };
  setSignInState(source, { attempt: { key, phase: "signing_in", hasOthers: false } });
  try {
    const outcome = await findSignIn(source, accountId, () => !isCancelled(key));
    if (isCancelled(key)) return;
    let readIds: ReadonlyArray<string> = [];
    if (outcome?.kind === "signed_in") {
      const signedInIds = outcome.accountIds;
      readIds = await enableSignedInChatAccounts({
        ws,
        source,
        accountId,
        signedInIds,
        isCancelled,
      });
    }
    await ws.refreshSnapshot();
    if (isCancelled(key)) return;
    if (outcome?.kind === "failed") fail(outcome.reason);
    else if (outcome?.kind === "signed_in" && source !== "whatsapp") {
      noteRefusal(source, key, readIds);
    } else setSignInState(source, IDLE);
  } catch (err) {
    fail(describeFailure(err, `${CHAT_SOURCE_NAMES[source]} could not be read`).text);
  }
}

/** Opens the app somebody has to sign in to, or says in its place why that did not work. */
async function openAwaitedApp(source: ChatSourceId): Promise<void> {
  const { attempt } = readSignInState(source);
  const reason = await openChatApp(source);
  const isStillWaiting = attempt !== undefined && readSignInState(source).attempt === attempt;
  if (reason === undefined || !isStillWaiting) return;
  cancelChatSignInSource(source);
  setSignInState(source, { failure: { key: attempt.key, reason } });
}

/**
 * Starts reading a chat app with the sign-in of its app on this Mac, for one account or for every
 * account when none is read. macOS may ask for the sign-in, so this can take a while. When the app
 * is on another account, it goes on by itself once the person switched there.
 */
export function useChatSignIn(ws: ReturnType<typeof useAirdustWorkspace>, source: ChatSourceId) {
  const { attempt, failure } = useSyncExternalStore(
    subscribeSignIn,
    () => readSignInState(source),
    () => IDLE,
  );
  const signIn = (accountId?: string) => {
    if (readSignInState(source).attempt?.phase === "signing_in") return;
    cancelChatSignInSource(source);
    void runSignIn(ws, source, accountId);
  };
  const cancelSignIn = (accountId: string) => {
    accountCancelGen.set(accountId, (accountCancelGen.get(accountId) ?? 0) + 1);
    const { attempt: running, failure: last } = readSignInState(source);
    const isAbout =
      (running ?? last)?.key === accountId ||
      (running === undefined && last?.accountIds?.includes(accountId) === true);
    if (isAbout) cancelChatSignInSource(source);
  };
  const openApp = () => void openAwaitedApp(source);
  const stopWaiting = () => cancelChatSignInSource(source);
  return {
    isSigningIn: attempt?.phase === "signing_in",
    signingInTarget: attempt?.phase === "signing_in" ? attempt.key : null,
    /** The account the person has to switch to or sign in to, or "" for any. */
    waitingFor: attempt?.phase === "waiting" ? attempt : null,
    /** Why the last try for an account ended, or for any with "". */
    findFailure: (key: string): string | undefined =>
      failure?.key === key || failure?.accountIds?.includes(key) === true
        ? failure.reason
        : undefined,
    signIn,
    cancelSignIn,
    stopWaiting,
    openApp,
    /** What an account shows while the person is asked to do something in the app. */
    findWait: (key: string): ChatSignInWait | undefined =>
      attempt?.phase === "waiting" && attempt.key === key
        ? {
            hasOthers: attempt.hasOthers,
            onOpenApp: openApp,
            onCancel: stopWaiting,
          }
        : undefined,
  };
}

/** The sign-in of every chat app, for a screen that shows them all. */
export function useChatSignIns(ws: ReturnType<typeof useAirdustWorkspace>) {
  return {
    teams: useChatSignIn(ws, "teams"),
    slack: useChatSignIn(ws, "slack"),
    whatsapp: useChatSignIn(ws, "whatsapp"),
  };
}

/** Which chat apps are being signed in to. */
export function readSigningIn(
  signIns: ReturnType<typeof useChatSignIns>,
): Readonly<Record<ChatSourceId, boolean>> {
  const { teams, slack, whatsapp } = signIns;
  return {
    teams: teams.isSigningIn,
    slack: slack.isSigningIn,
    whatsapp: whatsapp.isSigningIn,
  };
}
