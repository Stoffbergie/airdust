// @effect-diagnostics nodeBuiltinImport:off globalTimers:off
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";

const cancellable = new Set<NodeChildProcess.ChildProcess>();

/** Stops helpers that wait for an answer of the person, so that shutting down never waits for one. */
export function stopWaitingMacHelpers(): void {
  for (const child of cancellable) child.kill("SIGTERM");
  cancellable.clear();
}

interface HelperFailure {
  readonly ok: false;
  readonly error: string;
}

interface HelperCommand {
  readonly flag: string;
  readonly payload: object;
  readonly timeoutMs: number;
  readonly cancelOnStop?: boolean | undefined;
}

/** Runs one command of a signed helper app, which reads JSON and answers with whether it worked. */
export function runMacHelper<
  Result extends { readonly ok: boolean; readonly error?: string | undefined },
>(helperPath: string | undefined, command: HelperCommand): Promise<Result | HelperFailure> {
  if (process.platform !== "darwin") {
    return Promise.resolve({ ok: false, error: "not_darwin" });
  }
  if (helperPath === undefined || !NodeFS.existsSync(helperPath)) {
    return Promise.resolve({ ok: false, error: "helper_missing" });
  }
  return new Promise((resolve) => {
    const child = NodeChildProcess.spawn(helperPath, [command.flag], {
      stdio: ["pipe", "pipe", "pipe"],
    });
    if (command.cancelOnStop === true) cancellable.add(child);
    const chunks: Array<Buffer> = [];
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      cancellable.delete(child);
      resolve({ ok: false, error: "helper_timeout" });
    }, command.timeoutMs);
    child.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
    child.on("error", () => {
      clearTimeout(timer);
      cancellable.delete(child);
      resolve({ ok: false, error: "helper_spawn_failed" });
    });
    child.on("close", () => {
      clearTimeout(timer);
      cancellable.delete(child);
      let outcome: Result | HelperFailure = { ok: false, error: "invalid_response" };
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8").trim()) as Result;
        if (typeof parsed.ok === "boolean") {
          outcome = parsed;
        }
      } catch {
        outcome = { ok: false, error: "invalid_response" };
      }
      resolve(outcome);
    });
    child.stdin.on("error", () => undefined);
    child.stdin.end(JSON.stringify(command.payload));
  });
}
