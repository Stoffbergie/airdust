// @effect-diagnostics globalDate:off globalTimers:off nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";

import type { PageJob, PageReport, PageTask, WindowAnswer } from "@airdust/shared/whatsappPage";

/** The app asks for work again right after an answer, so a gap this long means it is gone. */
const GONE_AFTER_MS = 5000;
const HOLD_MS = 60_000;
/** How long a page that did not load is left alone when a text can go another way. */
const TRY_AGAIN_AFTER_MS = 5 * 60_000;

const NO_ANSWER: WindowAnswer = { reason: "whatsapp_no_answer", mayBeSent: true };

let waitingJob: PageJob | undefined;
let handedOut: PageJob | undefined;
let finishJob: ((answer: WindowAnswer | undefined) => void) | undefined;
let giveToApp: ((job: PageJob | undefined) => void) | undefined;
let lastAskedAtMs = Number.NEGATIVE_INFINITY;
let notLoadedAtMs = Number.NEGATIVE_INFINITY;

/** Whether the app is there with a page of WhatsApp Web that the person linked. */
export function isPageLinked(): boolean {
  const isAsking = giveToApp !== undefined || handedOut !== undefined;
  return isAsking || Date.now() - lastAskedAtMs < GONE_AFTER_MS;
}

/** Whether the page did not load a moment ago. Trying again takes long, and other texts wait. */
export function hasPageJustFailed(): boolean {
  return Date.now() - notLoadedAtMs < TRY_AGAIN_AFTER_MS;
}

/**
 * Does something on the page. Only one thing at a time may be asked of it. There is no answer when
 * the app turns out to be gone before it took the job, so nothing was done then.
 */
export async function runOnPage(
  task: PageTask,
  timeoutMs: number,
): Promise<WindowAnswer | undefined> {
  const job = { id: NodeCrypto.randomUUID(), task };
  const { promise, resolve } = Promise.withResolvers<WindowAnswer | undefined>();
  finishJob = resolve;
  waitingJob = job;
  giveToApp?.(job);
  const giveUpUntaken = () => {
    if (waitingJob === job) resolve(undefined);
  };
  const takeTimer = setTimeout(giveUpUntaken, GONE_AFTER_MS);
  const timer = setTimeout(() => resolve(NO_ANSWER), timeoutMs);
  const answer = await promise;
  clearTimeout(takeTimer);
  clearTimeout(timer);
  waitingJob = undefined;
  handedOut = undefined;
  finishJob = undefined;
  if (answer === undefined || answer === NO_ANSWER) return answer;
  const hasLoaded = answer.reason !== "whatsapp_page_not_loaded";
  notLoadedAtMs = hasLoaded ? Number.NEGATIVE_INFINITY : Date.now();
  return answer;
}

/** Takes the answer to the job that the app was given. */
export function takePageAnswer({ jobId, answer }: PageReport): void {
  if (handedOut?.id !== jobId) return;
  lastAskedAtMs = Date.now();
  handedOut = undefined;
  finishJob?.(answer);
}

/**
 * Waits for the next job. An app that asks without having answered the one it was given has started
 * again meanwhile.
 */
export async function waitForPageJob(isGone: AbortSignal): Promise<PageJob | undefined> {
  if (handedOut !== undefined) finishJob?.(NO_ANSWER);
  handedOut = undefined;
  giveToApp?.(undefined);
  const { promise, resolve } = Promise.withResolvers<PageJob | undefined>();
  const giveNothing = () => resolve(undefined);
  giveToApp = resolve;
  isGone.addEventListener("abort", giveNothing, { once: true });
  const timer = setTimeout(giveNothing, HOLD_MS);
  if (waitingJob !== undefined) resolve(waitingJob);
  const job = await promise;
  clearTimeout(timer);
  if (giveToApp === resolve) giveToApp = undefined;
  if (isGone.aborted) return undefined;
  lastAskedAtMs = Date.now();
  if (job === undefined || waitingJob !== job) return undefined;
  waitingJob = undefined;
  handedOut = job;
  return job;
}

/** Lets go of an app that waits for work, which would otherwise hold up the end of the daemon. */
export function stopGivingPageJobs(): void {
  giveToApp?.(undefined);
}
