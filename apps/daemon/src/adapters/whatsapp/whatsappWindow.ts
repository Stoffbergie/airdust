import { parseJsonSafe } from "../../store/queryRows.ts";
import { asRecord } from "../jsonValue.ts";
import { runMacTool } from "./macTool.ts";
import { isPageLinked, runOnPage } from "./whatsappPage.ts";
import type { WindowChat } from "./whatsappWindowChat.ts";
import { WINDOW_ELEMENTS_SOURCE } from "./whatsappWindowElements.ts";
import { WINDOW_FRONT_SOURCE } from "./whatsappWindowFront.ts";
import { WINDOW_STEPS_SOURCE } from "./whatsappWindowSteps.ts";
import { WINDOW_TASKS_SOURCE } from "./whatsappWindowTasks.ts";

/** MacOS calls its function `run` by itself. */
const PROGRAM = [
  WINDOW_ELEMENTS_SOURCE,
  "const ax = readElements();",
  WINDOW_STEPS_SOURCE,
  WINDOW_FRONT_SOURCE,
  WINDOW_TASKS_SOURCE,
].join("\n");
const ASK_TIMEOUT_MS = 20_000;
const TASK_TIMEOUT_MS = 120_000;

/** Something to do in a conversation, in WhatsApp's own window. */
export type WindowTask =
  | { readonly kind: "file"; readonly path: string }
  | {
      readonly kind: "answer";
      readonly messageId: string;
      readonly text: string;
      /** Whether an earlier try can have left the text in WhatsApp's box. */
      readonly mayBeLeft: boolean;
    }
  | {
      readonly kind: "react";
      readonly messageId: string;
      readonly emoji: string;
      readonly isOn: boolean;
    }
  | { readonly kind: "read" };

/** How it went. Without a reason everything was done. */
export interface WindowAnswer {
  readonly reason?: string | undefined;
  /** Whether a message can be on its way, also when something went wrong after that. */
  readonly mayBeSent: boolean;
  /** Whether it still stands in WhatsApp's window, where the person can send it. */
  readonly isLeft?: boolean | undefined;
}

/** How often to look whether WhatsApp's window is free, and for how long. */
export const FREE_INTERVAL_MS = 3000;
export const FREE_WAIT_MS = 60_000;
const NOT_FREE = new Set(["whatsapp_in_use", "whatsapp_locked"]);

/** Whether WhatsApp's window cannot be used at this moment, while it may be a little later. */
export function isFreeLater(reason: string): boolean {
  return NOT_FREE.has(reason);
}

let lastTask: Promise<unknown> = Promise.resolve();

async function runProgram(task: object, timeoutMs: number): Promise<Record<string, unknown>> {
  const args = ["-l", "JavaScript", "-e", PROGRAM];
  const input = JSON.stringify(task);
  const { output } = await runMacTool("/usr/bin/osascript", args, timeoutMs, input);
  return asRecord(parseJsonSafe<unknown>(output, {}));
}

/**
 * Whether Airdust can do more than send texts: on the linked page of WhatsApp Web, or because macOS
 * lets it use the windows of other apps. It can also ask the person for that.
 */
export async function mayUseWindows(isAsking = false): Promise<boolean> {
  if (isPageLinked()) return true;
  const { isAllowed } = await runProgram({ kind: "ask", isAsking }, ASK_TIMEOUT_MS);
  return isAllowed === true;
}

type DescribeChat = () => WindowChat | undefined | Promise<WindowChat | undefined>;

async function describeNow(describeChat: DescribeChat): Promise<WindowChat | string> {
  try {
    return (await describeChat()) ?? "stopped";
  } catch {
    return "whatsapp_unreadable";
  }
}

/**
 * Does something in WhatsApp, on the linked page of WhatsApp Web when there is one and otherwise in
 * its window, in the background and one thing after the other. Asks for the conversation when its
 * turn has come, and does nothing when there is none by then.
 */
export function runInWindow(describeChat: DescribeChat, task: WindowTask): Promise<WindowAnswer> {
  const answer = lastTask.then(async (): Promise<WindowAnswer> => {
    const chat = await describeNow(describeChat);
    if (typeof chat === "string") return { reason: chat, mayBeSent: false };
    if (isPageLinked()) return runOnPage({ ...task, chat }, TASK_TIMEOUT_MS);
    const { reason, mayBeSent, isLeft } = await runProgram({ ...task, chat }, TASK_TIMEOUT_MS);
    if (typeof mayBeSent !== "boolean") return { reason: "whatsapp_no_answer", mayBeSent: true };
    return { mayBeSent, isLeft: isLeft === true, ...(typeof reason === "string" && { reason }) };
  });
  lastTask = answer;
  return answer;
}
