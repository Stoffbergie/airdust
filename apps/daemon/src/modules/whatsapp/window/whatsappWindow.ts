// @effect-diagnostics globalTimers:off
import { asRecord } from "../../../formats/jsonValue.ts";
import { runMacTool } from "../../../mac/macTool.ts";
import { parseJsonSafe } from "../../../store/queryRows.ts";
import { readWhatsAppState, withQuietWhatsApp } from "./whatsappApp.ts";
import { askWhatsAppHelper, hasWhatsAppHelper } from "./whatsappHelper.ts";
import type { WindowChat } from "./whatsappWindowChat.ts";
import { WINDOW_ELEMENTS_SOURCE } from "./whatsappWindowElements.ts";
import { WINDOW_FRONT_SOURCE } from "./whatsappWindowFront.ts";
import { WINDOW_LIST_SOURCE } from "./whatsappWindowList.ts";
import { WINDOW_STEPS_SOURCE } from "./whatsappWindowSteps.ts";
import type { WindowAnswer, WindowTask } from "./whatsappWindowTask.ts";
import { WINDOW_TASKS_SOURCE } from "./whatsappWindowTasks.ts";

/** MacOS calls its function `run` by itself. */
const PROGRAM = [
  WINDOW_ELEMENTS_SOURCE,
  "const ax = readElements();",
  WINDOW_STEPS_SOURCE,
  WINDOW_LIST_SOURCE,
  WINDOW_FRONT_SOURCE,
  WINDOW_TASKS_SOURCE,
].join("\n");
const ASK_TIMEOUT_MS = 20_000;
const TASK_TIMEOUT_MS = 120_000;
const HELPER_TIMEOUT_MS = 45_000;
/**
 * How long a chat stays open out of sight for the next message, before nothing in it counts as
 * read.
 */
const CLOSE_CHAT_AFTER_MS = 30_000;

/** How often to look whether WhatsApp's window is free, and for how long. */
export const FREE_INTERVAL_MS = 3000;
export const FREE_WAIT_MS = 60_000;
const NOT_FREE = new Set(["whatsapp_in_use", "whatsapp_locked", "whatsapp_uncovered"]);
/**
 * Why a reaction goes through the menu of the message, which has every emoji, needs no box, is
 * there for older messages too, and comes with a slower way to find the chat.
 */
const REACTION_NEEDS_MENU = new Set([
  "whatsapp_not_offered",
  "whatsapp_draft",
  "whatsapp_read_only",
  "whatsapp_other_message",
  "whatsapp_chat_not_found",
]);
/** Why an answer that is begun with a swipe does, as the menu needs neither a swipe nor a cover. */
const SWIPE_NEEDS_MENU = new Set([
  "whatsapp_message_not_found",
  "whatsapp_not_offered",
  "whatsapp_other_message",
  "whatsapp_chat_not_found",
  "whatsapp_uncovered",
]);

/** Whether something cannot be done in WhatsApp at this moment, while it may be a little later. */
export function isFreeLater(reason: string): boolean {
  return NOT_FREE.has(reason);
}

let lastTask: Promise<unknown> = Promise.resolve();
let closeTimer: ReturnType<typeof setTimeout> | undefined;

async function runProgram(task: object, timeoutMs: number): Promise<Record<string, unknown>> {
  const args = ["-l", "JavaScript", "-e", PROGRAM];
  const input = JSON.stringify(task);
  const { output } = await runMacTool("/usr/bin/osascript", args, timeoutMs, input);
  return asRecord(parseJsonSafe<unknown>(output, {}));
}

let hadAccess = false;

/** Whether macOS lets Airdust use the windows of other apps, which it can also ask the person for. */
export async function hasWindowAccess(isAsking = false): Promise<boolean> {
  const { isAllowed } =
    !isAsking && hasWhatsAppHelper()
      ? await askWhatsAppHelper({ kind: "access" }, ASK_TIMEOUT_MS)
      : await runProgram({ kind: "ask", isAsking }, ASK_TIMEOUT_MS);
  hadAccess = isAllowed === true;
  return hadAccess;
}

/** Whether macOS allowed that when it was last looked at. */
export function hadWindowAccess(): boolean {
  return hadAccess;
}

type DescribeChat = () => WindowChat | undefined | Promise<WindowChat | undefined>;

async function describeNow(describeChat: DescribeChat): Promise<WindowChat | string> {
  try {
    return (await describeChat()) ?? "stopped";
  } catch {
    return "whatsapp_unreadable";
  }
}

/** Whether texts go out by keys that WhatsApp hears while nothing of it is in sight. */
export async function canTypeOutOfSight(): Promise<boolean> {
  return hasWhatsAppHelper() && (await readWhatsAppState()) === "hidden";
}

function closeChatLater(): void {
  clearTimeout(closeTimer);
  closeTimer = setTimeout(() => {
    void inTurn(async () => {
      const { reason } = await askWhatsAppHelper({ kind: "close" }, HELPER_TIMEOUT_MS);
      if (reason === "whatsapp_locked") closeChatLater();
    });
  }, CLOSE_CHAT_AFTER_MS);
  closeTimer.unref();
}

/** Whether the arrow keys reach a message. They only go to the newest one, by its words. */
function isForKeys(messageId: string, { messages: [newest] }: WindowChat): boolean {
  return newest?.id === messageId && newest.words !== "";
}

/** Whether the helper can do something out of sight. It only reacts with the arrow keys. */
function isForHelper(task: WindowTask, chat: WindowChat): boolean {
  if (task.kind === "react") return isForKeys(task.messageId, chat);
  return ["text", "change", "answer", "file"].includes(task.kind);
}

async function runByHelper(task: WindowTask, chat: WindowChat): Promise<Record<string, unknown>> {
  clearTimeout(closeTimer);
  try {
    return await askWhatsAppHelper({ ...task, chat }, HELPER_TIMEOUT_MS);
  } finally {
    closeChatLater();
  }
}

/** Whether the menu of the message can still do what the helper refused. */
function needsMenu(task: WindowTask, chat: WindowChat, reason: unknown): boolean {
  if (task.kind === "react") return REACTION_NEEDS_MENU.has(String(reason));
  if (task.kind !== "answer" || isForKeys(task.messageId, chat)) return false;
  return SWIPE_NEEDS_MENU.has(String(reason));
}

async function runTask(task: WindowTask, chat: WindowChat): Promise<Record<string, unknown>> {
  const isOutOfSight = (await readWhatsAppState()) === "hidden";
  if (isOutOfSight && hasWhatsAppHelper() && isForHelper(task, chat)) {
    const answer = await runByHelper(task, chat);
    if (!needsMenu(task, chat, answer["reason"])) return answer;
  }
  if (task.kind === "change") return { reason: "whatsapp_in_use", mayBeSent: false };
  return runProgram({ ...task, chat, isOutOfSight }, TASK_TIMEOUT_MS);
}

/** Has one thing after the other use WhatsApp. */
function inTurn<T>(run: () => Promise<T>): Promise<T> {
  const answer = lastTask.then(run);
  lastTask = answer.catch(() => undefined);
  return answer;
}

/**
 * Does something in WhatsApp's window, in the background and one thing after the other. Asks for
 * the conversation when its turn has come, and does nothing when there is none by then.
 */
export function runInWindow(describeChat: DescribeChat, task: WindowTask): Promise<WindowAnswer> {
  const run = async (): Promise<WindowAnswer> => {
    const chat = await describeNow(describeChat);
    if (typeof chat === "string") return { reason: chat, mayBeSent: false };
    const { reason, mayBeSent, isLeft } = await runTask(task, chat);
    if (typeof mayBeSent !== "boolean") return { reason: "whatsapp_no_answer", mayBeSent: true };
    return { mayBeSent, isLeft: isLeft === true, ...(typeof reason === "string" && { reason }) };
  };
  return inTurn(() => withQuietWhatsApp(run));
}
