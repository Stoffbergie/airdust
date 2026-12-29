// @effect-diagnostics globalDate:off globalTimers:off nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";

import type { WindowAnswer, WindowTask } from "./whatsappWindow.ts";
import type { WindowChat } from "./whatsappWindowChat.ts";

/** The app asks for work again right after an answer, so a gap this long means it is gone. */
const GONE_AFTER_MS = 5000;
const HOLD_MS = 60_000;

type PageTask = WindowTask & { readonly chat: WindowChat };

/** One thing to do on the hidden page of WhatsApp Web that the app keeps. */
interface PageJob {
  readonly id: string;
  readonly task: PageTask;
}

/** What the app says when it asks for work: how its last job went, when it had one. */
export interface PageReport {
  readonly jobId?: string | undefined;
  readonly answer?: WindowAnswer | undefined;
}

const NO_ANSWER: WindowAnswer = { reason: "whatsapp_no_answer", mayBeSent: true };

let waitingJob: PageJob | undefined;
let handedOut: PageJob | undefined;
let finishJob: ((answer: WindowAnswer) => void) | undefined;
let giveToApp: ((job: PageJob | undefined) => void) | undefined;
let lastAskedAtMs = Number.NEGATIVE_INFINITY;

/** Whether the app is there with a page of WhatsApp Web that the person linked. */
export function isPageLinked(): boolean {
  const isAsking = giveToApp !== undefined || handedOut !== undefined;
  return isAsking || Date.now() - lastAskedAtMs < GONE_AFTER_MS;
}

/** Does something on the page. Only one thing at a time may be asked of it. */
export async function runOnPage(task: PageTask, timeoutMs: number): Promise<WindowAnswer> {
  const job = { id: NodeCrypto.randomUUID(), task };
  const { promise, resolve } = Promise.withResolvers<WindowAnswer>();
  finishJob = resolve;
  waitingJob = job;
  giveToApp?.(job);
  const giveUp = () => resolve(waitingJob === job ? { ...NO_ANSWER, mayBeSent: false } : NO_ANSWER);
  const timer = setTimeout(giveUp, timeoutMs);
  const answer = await promise;
  clearTimeout(timer);
  waitingJob = undefined;
  handedOut = undefined;
  finishJob = undefined;
  return answer;
}

/**
 * Takes the answer to the last job and waits for the next one. An app that asks without an answer
 * to the job it was given has started again meanwhile.
 */
export async function takePageJob(
  { jobId, answer }: PageReport,
  isGone: AbortSignal,
): Promise<PageJob | undefined> {
  if (handedOut !== undefined) {
    finishJob?.(jobId === handedOut.id && answer !== undefined ? answer : NO_ANSWER);
    handedOut = undefined;
  }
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
