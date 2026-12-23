// @effect-diagnostics nodeBuiltinImport:off globalTimers:off
import * as NodeChildProcess from "node:child_process";

const MAIL_BUNDLE_ID = "com.apple.mail";
const DEFAULT_SCRIPT_TIMEOUT_MS = 30_000;
const IDLE_RETIRE_MS = 120_000;
const ERR_AUTOMATION_DENIED = -1743;

/** Result of executing one AppleScript program inside the persistent JXA `osascript` worker. */
export type MailScriptRunResult =
  | { readonly ok: true; readonly text: string }
  | {
      readonly ok: false;
      readonly reason:
        | "not_darwin"
        | "mail_not_running"
        | "outdated"
        | "automation_denied"
        | "timed_out"
        | "worker_failed"
        | "script_failed";
      readonly errorNumber?: number | undefined;
    };

/** Interface implemented by `MailScriptingWorker` and test doubles. */
export interface MailScriptRunner {
  /** Runs a script when its turn comes, unless `isCurrent` then says it no longer applies. */
  readonly runAppleScript: (
    source: string,
    timeoutMs?: number,
    isCurrent?: () => boolean,
  ) => Promise<MailScriptRunResult>;
  readonly dispose: () => void;
}

const WORKER_SOURCE = String.raw`
ObjC.import("Foundation");
const app = Application.currentApplication();
app.includeStandardAdditions = true;
function asciiJson(value) {
  return JSON.stringify(value).replace(/[\u007f-\uffff]/g, function (character) {
    return "\\u" + ("000" + character.charCodeAt(0).toString(16)).slice(-4);
  });
}
function execute(request) {
  try {
    const result = app.runScript(request.source, { in: "AppleScript" });
    const text = result === undefined || result === null ? "" : String(result);
    return { id: request.id, ok: true, text: text };
  } catch (error) {
    const number = typeof error.errorNumber === "number" ? error.errorNumber : -2700;
    return { id: request.id, ok: false, number: number };
  }
}
function run() {
  const input = $.NSFileHandle.fileHandleWithStandardInput;
  const output = $.NSFileHandle.fileHandleWithStandardOutput;
  let buffer = "";
  for (;;) {
    const data = input.availableData;
    if (Number(data.length) === 0) return "";
    buffer += $.NSString.alloc.initWithDataEncoding(data, $.NSUTF8StringEncoding).js;
    let newline = buffer.indexOf("\n");
    while (newline >= 0) {
      const line = buffer.slice(0, newline);
      buffer = buffer.slice(newline + 1);
      const reply = execute(JSON.parse(line));
      output.writeData($(asciiJson(reply) + "\n").dataUsingEncoding($.NSUTF8StringEncoding));
      newline = buffer.indexOf("\n");
    }
  }
}
`;

function toAsciiJsonLine(value: unknown): string {
  const escaped = JSON.stringify(value).replace(
    /[\u007f-\uffff]/g,
    (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
  return `${escaped}\n`;
}

function isMailRunningAsync(): Promise<boolean> {
  if (process.platform !== "darwin") {
    return Promise.resolve(false);
  }
  return new Promise((resolve) => {
    NodeChildProcess.execFile(
      "/usr/bin/lsappinfo",
      ["info", "-long", MAIL_BUNDLE_ID],
      { encoding: "utf8", timeout: 3000 },
      (error, stdout) => {
        if (error !== null) {
          resolve(false);
          return;
        }
        const pidMatch = /"pid"\s*=\s*(\d+)/.exec(stdout);
        resolve(pidMatch !== null && Number(pidMatch[1]) > 0);
      },
    );
  });
}

interface PendingReply {
  readonly id: number;
  readonly resolve: (result: MailScriptRunResult) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

/**
 * Long-lived JXA `osascript` worker executing serialized AppleScript commands over ASCII JSON
 * lines, retiring after 2 minutes idle and checking `lsappinfo` so Mail is never launched by
 * surprise.
 */
export class MailScriptingWorker implements MailScriptRunner {
  private child: NodeChildProcess.ChildProcess | undefined;
  private stdoutBuf = "";
  private nextId = 1;
  private pending: PendingReply | undefined;
  private idleTimer: ReturnType<typeof setTimeout> | undefined;
  private queue: Promise<void> = Promise.resolve();

  private resetIdleTimer(): void {
    if (this.idleTimer !== undefined) {
      clearTimeout(this.idleTimer);
    }
    this.idleTimer = setTimeout(() => {
      if (this.pending === undefined) {
        this.stopChild();
      }
    }, IDLE_RETIRE_MS);
    this.idleTimer.unref();
  }

  private stopChild(): void {
    if (this.idleTimer !== undefined) {
      clearTimeout(this.idleTimer);
      this.idleTimer = undefined;
    }
    if (this.child !== undefined) {
      try {
        this.child.kill("SIGKILL");
      } catch {
        void 0;
      }
      this.child = undefined;
    }
    this.stdoutBuf = "";
  }

  private resolvePending(result: MailScriptRunResult): void {
    const active = this.pending;
    if (active === undefined) return;
    this.pending = undefined;
    clearTimeout(active.timer);
    active.resolve(result);
  }

  private handleStdoutLine(line: string): void {
    if (this.pending === undefined || line.trim().length === 0) return;
    try {
      const parsed = JSON.parse(line) as {
        readonly id?: unknown;
        readonly ok?: unknown;
        readonly text?: unknown;
        readonly number?: unknown;
      };
      if (parsed.id !== this.pending.id) return;
      if (parsed.ok === true) {
        this.resolvePending({ ok: true, text: typeof parsed.text === "string" ? parsed.text : "" });
        return;
      }
      const errNum = typeof parsed.number === "number" ? parsed.number : -2700;
      this.resolvePending({
        ok: false,
        reason: errNum === ERR_AUTOMATION_DENIED ? "automation_denied" : "script_failed",
        errorNumber: errNum,
      });
    } catch {
      void 0;
    }
  }

  private ensureWorker(): NodeChildProcess.ChildProcess {
    if (this.child !== undefined && this.child.exitCode === null && !this.child.killed) {
      return this.child;
    }
    this.stopChild();
    const child = NodeChildProcess.spawn(
      "/usr/bin/osascript",
      ["-l", "JavaScript", "-e", WORKER_SOURCE],
      {
        stdio: ["pipe", "pipe", "ignore"],
      },
    );
    child.stdout.on("data", (chunk: Buffer) => {
      this.stdoutBuf += chunk.toString("utf8");
      let nl = this.stdoutBuf.indexOf("\n");
      while (nl >= 0) {
        const line = this.stdoutBuf.slice(0, nl);
        this.stdoutBuf = this.stdoutBuf.slice(nl + 1);
        this.handleStdoutLine(line);
        nl = this.stdoutBuf.indexOf("\n");
      }
    });
    child.on("exit", () => {
      if (this.child === child) {
        this.child = undefined;
        this.resolvePending({ ok: false, reason: "worker_failed" });
      }
    });
    child.on("error", () => {
      if (this.child === child) {
        this.child = undefined;
        this.resolvePending({ ok: false, reason: "worker_failed" });
      }
    });
    this.child = child;
    return child;
  }

  private async runLocked(
    source: string,
    timeoutMs: number,
    isCurrent: () => boolean,
  ): Promise<MailScriptRunResult> {
    if (process.platform !== "darwin") {
      return { ok: false, reason: "not_darwin" };
    }
    if (!(await isMailRunningAsync())) {
      return { ok: false, reason: "mail_not_running" };
    }
    if (!isCurrent()) return { ok: false, reason: "outdated" };
    const child = this.ensureWorker();
    const id = this.nextId;
    this.nextId += 1;
    const outcome = await new Promise<MailScriptRunResult>((resolve) => {
      const timer = setTimeout(() => {
        this.stopChild();
        this.resolvePending({ ok: false, reason: "timed_out" });
      }, timeoutMs);
      this.pending = { id, resolve, timer };
      if (child.stdin === null || !child.stdin.writable) {
        this.stopChild();
        this.resolvePending({ ok: false, reason: "worker_failed" });
        return;
      }
      child.stdin.write(toAsciiJsonLine({ id, source }), (err) => {
        if (err !== null && err !== undefined) {
          this.stopChild();
          this.resolvePending({ ok: false, reason: "worker_failed" });
        }
      });
    });
    this.resetIdleTimer();
    return outcome;
  }

  runAppleScript(
    source: string,
    timeoutMs = DEFAULT_SCRIPT_TIMEOUT_MS,
    isCurrent = () => true,
  ): Promise<MailScriptRunResult> {
    const task = this.queue.then(() => this.runLocked(source, timeoutMs, isCurrent));
    this.queue = task.then(
      () => undefined,
      () => undefined,
    );
    return task;
  }

  dispose(): void {
    this.resolvePending({ ok: false, reason: "worker_failed" });
    this.stopChild();
  }
}
