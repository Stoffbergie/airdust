// @effect-diagnostics nodeBuiltinImport:off
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

/** What a tool of macOS answered. One that took too long was stopped, and did not end well. */
export interface MacToolAnswer {
  readonly hasWorked: boolean;
  readonly output: string;
}

/** Runs a tool that comes with macOS. */
export function runMacTool(
  path: string,
  args: ReadonlyArray<string>,
  timeoutMs: number,
): Promise<MacToolAnswer> {
  return new Promise((resolve) => {
    NodeChildProcess.execFile(
      path,
      args,
      { encoding: "utf8", timeout: timeoutMs, killSignal: "SIGKILL" },
      (error, output) => resolve({ hasWorked: error === null, output }),
    );
  });
}

/** Runs something with a folder of its own, which is gone afterwards, also when Airdust quits. */
export async function withOwnFolder<T>(use: (folder: string) => Promise<T>): Promise<T> {
  const folder = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "airdust-whatsapp-"));
  const remove = () => NodeFS.rmSync(folder, { recursive: true, force: true });
  process.once("exit", remove);
  try {
    return await use(folder);
  } finally {
    process.off("exit", remove);
    remove();
  }
}
