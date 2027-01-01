// @effect-diagnostics nodeBuiltinImport:off globalTimers:off
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeReadline from "node:readline";
import type * as NodeStream from "node:stream";
import * as NodeURL from "node:url";

import { asRecord } from "../../../formats/jsonValue.ts";
import { parseJsonSafe } from "../../../store/queryRows.ts";

/** One that does nothing costs no power, but some memory. */
const RETIRE_AFTER_MS = 2 * 60_000;

type Answer = Readonly<Record<string, unknown>>;

interface ReadyHelper {
  readonly child: NodeChildProcess.ChildProcessByStdio<
    NodeStream.Writable,
    NodeStream.Readable,
    null
  >;
  /** Who waits for an answer. They come in the order of the questions. */
  readonly waiting: Array<(answer: Answer) => void>;
}

let ready: ReadyHelper | undefined;
let retireTimer: ReturnType<typeof setTimeout> | undefined;

function findHelperPath(): string {
  const given = process.env["AIRDUST_WHATSAPP_HELPER"];
  if (given !== undefined && given.length > 0) return given;
  const folder = NodePath.dirname(NodeURL.fileURLToPath(import.meta.url));
  const built = "../../../../../../helpers/whatsapp/.build/release/airdust-whatsapp-helper";
  return NodePath.resolve(folder, built);
}

/** Whether the program that uses WhatsApp out of sight came with this Airdust. */
export function hasWhatsAppHelper(): boolean {
  return process.platform === "darwin" && NodeFS.existsSync(findHelperPath());
}

function startHelper(): ReadyHelper {
  const child = NodeChildProcess.spawn(findHelperPath(), [], {
    stdio: ["pipe", "pipe", "ignore"],
  });
  const helper: ReadyHelper = { child, waiting: [] };
  const end = () => {
    if (ready === helper) ready = undefined;
    for (const answer of helper.waiting.splice(0)) answer({});
  };
  child.stdin.on("error", () => undefined);
  child.once("error", end);
  child.once("exit", end);
  NodeReadline.createInterface({ input: child.stdout }).on("line", (line) => {
    helper.waiting.shift()?.(asRecord(parseJsonSafe<unknown>(line, {})));
  });
  return helper;
}

function retireLater(): void {
  clearTimeout(retireTimer);
  retireTimer = setTimeout(() => {
    ready?.child.stdin.end();
    ready = undefined;
  }, RETIRE_AFTER_MS);
  retireTimer.unref();
}

/**
 * Asks the helper to do something, and keeps it ready for the next time. The answer is empty when
 * it stopped halfway or took too long.
 */
export function askWhatsAppHelper(task: object, timeoutMs: number): Promise<Answer> {
  clearTimeout(retireTimer);
  ready ??= startHelper();
  const helper = ready;
  return new Promise((resolve) => {
    const tooLate = setTimeout(() => helper.child.kill("SIGKILL"), timeoutMs);
    helper.waiting.push((answer) => {
      clearTimeout(tooLate);
      retireLater();
      resolve(answer);
    });
    helper.child.stdin.write(`${JSON.stringify(task)}\n`);
  });
}
