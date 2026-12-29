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

let known: Environment | undefined;
let reading: Promise<Environment | undefined> | undefined;

/** Keeps the last answer of the shell. One that failed is asked for again the next time. */
async function lookUpEnvironment(): Promise<Environment> {
  reading ??= readTerminalEnvironment().finally(() => {
    reading = undefined;
  });
  known = (await reading) ?? known;
  return known ?? guessTerminalEnvironment();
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
  const env = await lookUpEnvironment();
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

/** Lets a program write the next message of a chat, or gives nothing when that did not work. */
export async function writeReply(
  writer: ReplyWriterId,
  options: { readonly dataDir: string; readonly chat: string; readonly signal: AbortSignal },
): Promise<string | undefined> {
  const program = REPLY_WRITER_PROGRAMS[writer];
  const { hasWorked, output } = await runProgram(writer, program.writeArgs, {
    env: known ?? (await lookUpEnvironment()),
    folder: writerFolder(options.dataDir),
    timeoutMs: WRITE_TIMEOUT_MS,
    input: options.chat,
    signal: options.signal,
  });
  return hasWorked ? program.readAnswer(output) : undefined;
}
