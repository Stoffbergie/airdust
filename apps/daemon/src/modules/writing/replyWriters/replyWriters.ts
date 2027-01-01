// @effect-diagnostics nodeBuiltinImport:off
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { ReplyWriterId, type ReplyWritersView } from "@airdust/contracts";

import { REPLY_WRITER_PROGRAMS } from "./replyWriterPrograms.ts";
import {
  type Environment,
  guessTerminalEnvironment,
  readTerminalEnvironment,
} from "./terminalEnvironment.ts";

const SIGN_IN_TIMEOUT_MS = 10_000;
const WRITE_TIMEOUT_MS = 20_000;
const LIST_TIMEOUT_MS = 3_000;
const MAX_OUTPUT_BYTES = 8 * 1024 * 1024;

let environment: Environment | undefined;
let hasShellAnswered = false;
let reading: Promise<Environment | undefined> | undefined;

/** Keeps the last answer of the shell, or a guess for as long as it gave none. */
async function askShell(): Promise<Environment> {
  reading ??= readTerminalEnvironment().finally(() => {
    reading = undefined;
  });
  const answer = await reading;
  hasShellAnswered ||= answer !== undefined;
  environment = answer ?? environment ?? guessTerminalEnvironment();
  return environment;
}

/** Waits for the shell only once. While it gave no answer, it is asked again in the background. */
async function getEnvironment(): Promise<Environment> {
  const current = environment ?? (await askShell());
  if (!hasShellAnswered) void askShell();
  return current;
}

interface ProgramAnswer {
  readonly isInstalled: boolean;
  readonly hasWorked: boolean;
  readonly output: string;
}

async function runProgram(
  writer: ReplyWriterId,
  args: ReadonlyArray<string>,
  options: {
    readonly env: Environment;
    /** An empty folder, so a program finds no project and always the same place. */
    readonly folder: string;
    readonly timeoutMs: number;
    readonly input?: string;
    readonly signal?: AbortSignal;
  },
): Promise<ProgramAnswer> {
  if (options.signal?.aborted === true) return { isInstalled: true, hasWorked: false, output: "" };
  NodeFS.mkdirSync(options.folder, { recursive: true });
  return new Promise((resolve) => {
    const child = NodeChildProcess.execFile(
      REPLY_WRITER_PROGRAMS[writer].command,
      args,
      {
        encoding: "utf8",
        env: options.env,
        cwd: options.folder,
        timeout: options.timeoutMs,
        maxBuffer: MAX_OUTPUT_BYTES,
        signal: options.signal,
      },
      (error, output) =>
        resolve({ isInstalled: error?.code !== "ENOENT", hasWorked: error === null, output }),
    );
    child.stdin?.on("error", () => undefined);
    child.stdin?.end(options.input ?? "");
  });
}

function writerFolder(dataDir: string): string {
  return NodePath.join(dataDir, "reply-writer");
}

/** Finds the programs that can suggest a reply, and looks again each time. */
export async function findReplyWriters(dataDir: string): Promise<ReplyWritersView["found"]> {
  const env = await askShell();
  const answers = await Promise.all(
    ReplyWriterId.literals.map(async (id) => ({
      id,
      answer: await runProgram(id, REPLY_WRITER_PROGRAMS[id].signInArgs, {
        env,
        folder: writerFolder(dataDir),
        timeoutMs: SIGN_IN_TIMEOUT_MS,
      }),
    })),
  );
  return answers
    .filter(({ answer }) => answer.isInstalled)
    .map(({ id, answer }) => ({ id, isSignedIn: answer.hasWorked }));
}

/** Names the newest model the account can use, or none, so the program takes its own default. */
async function chooseModelArgs(
  writer: ReplyWriterId,
  options: {
    readonly env: Environment;
    readonly folder: string;
    readonly signal: AbortSignal;
  },
): Promise<ReadonlyArray<string>> {
  const { modelList } = REPLY_WRITER_PROGRAMS[writer];
  if (modelList === undefined) return [];
  const { hasWorked, output } = await runProgram(writer, modelList.args, {
    ...options,
    timeoutMs: LIST_TIMEOUT_MS,
  });
  const model = hasWorked ? modelList.findNewest(output) : undefined;
  return model === undefined ? [] : ["--model", model];
}

/**
 * Lets a program write the next message of a chat, or gives nothing when that did not work. The
 * list of models can name one the account may not use, so its own default is tried after that.
 */
export async function writeReply(
  writer: ReplyWriterId,
  options: { readonly dataDir: string; readonly chat: string; readonly signal: AbortSignal },
): Promise<string | undefined> {
  const program = REPLY_WRITER_PROGRAMS[writer];
  const setting = {
    env: await getEnvironment(),
    folder: writerFolder(options.dataDir),
    signal: options.signal,
  };
  const write = (modelArgs: ReadonlyArray<string>) =>
    runProgram(writer, [...program.writeArgs, ...modelArgs], {
      ...setting,
      timeoutMs: WRITE_TIMEOUT_MS,
      input: options.chat,
    });
  const modelArgs = await chooseModelArgs(writer, setting);
  let answer = await write(modelArgs);
  if (!answer.hasWorked && modelArgs.length > 0) answer = await write([]);
  return answer.hasWorked ? program.readAnswer(answer.output) : undefined;
}
