// @effect-diagnostics nodeBuiltinImport:off globalConsole:off globalTimers:off -- Plain Node supervisor for local development.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodePath from "node:path";

type Mode = "dev" | "dev:server" | "dev:web" | "dev:desktop";
type ServerMode = "live" | "readonly" | "fake";

const MODES: ReadonlyArray<Mode> = ["dev", "dev:server", "dev:web", "dev:desktop"];
const SERVER_MODES: ReadonlyArray<ServerMode> = ["live", "readonly", "fake"];
const repoRoot = NodePath.join(import.meta.dirname, "..");
const serverPort = Number(process.env.TEAMDUST_PORT ?? 4783);
const webPort = Number(process.env.PORT ?? 5743);

interface Task {
  readonly name: string;
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  readonly cwd: string;
  readonly env?: Record<string, string>;
  readonly unsetEnv?: ReadonlyArray<string>;
}

const children = new Set<NodeChildProcess.ChildProcess>();
let stopping = false;

function stopGroup(pid: number): void {
  try {
    process.kill(-pid, "SIGTERM");
  } catch {}
}

function forceStopGroup(pid: number): void {
  try {
    process.kill(-pid, "SIGKILL");
  } catch {}
}

function stopAll(exitCode: number): void {
  if (stopping) return;
  stopping = true;
  for (const child of children) {
    if (child.pid !== undefined && child.exitCode === null) stopGroup(child.pid);
  }
  process.exitCode = exitCode;
  setTimeout(() => {
    for (const child of children) {
      if (child.pid !== undefined && child.exitCode === null) forceStopGroup(child.pid);
    }
  }, 3_000).unref();
}

function buildEnv(task: Task): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, ...task.env };
  for (const key of task.unsetEnv ?? []) {
    delete env[key];
  }
  return env;
}

function start(task: Task): NodeChildProcess.ChildProcess {
  const child = NodeChildProcess.spawn(task.command, task.args, {
    cwd: task.cwd,
    env: buildEnv(task),
    stdio: "inherit",
    detached: true,
  });
  children.add(child);
  child.on("exit", (code) => {
    children.delete(child);
    if (!stopping) {
      console.log(`[dev] ${task.name} exited with ${code ?? "a signal"}; stopping the rest.`);
      stopAll(code ?? 1);
    }
  });
  return child;
}

function runOnce(task: Task): void {
  const result = NodeChildProcess.spawnSync(task.command, task.args, {
    cwd: task.cwd,
    env: buildEnv(task),
    stdio: "inherit",
  });
  if (result.status !== 0) throw new Error(`${task.name} failed.`);
}

function readServerMode(argument: string | undefined): ServerMode {
  const requested = argument?.replace(/^--/, "") ?? process.env.TEAMDUST_MODE ?? "live";
  const mode = requested as ServerMode;
  if (!SERVER_MODES.includes(mode)) {
    throw new Error(`The server mode must be one of ${SERVER_MODES.join(", ")}.`);
  }
  return mode;
}

function serverTask(token: string, serverMode: ServerMode): Task {
  return {
    name: "server",
    command: process.execPath,
    args: ["--watch", "src/bin.ts"],
    cwd: NodePath.join(repoRoot, "apps/server"),
    env: {
      TEAMDUST_PORT: String(serverPort),
      TEAMDUST_TOKEN: token,
      TEAMDUST_MODE: serverMode,
    },
  };
}

function webTask(): Task {
  return {
    name: "web",
    command: "pnpm",
    args: ["exec", "vp", "dev"],
    cwd: NodePath.join(repoRoot, "apps/web"),
    env: { PORT: String(webPort), TEAMDUST_PORT: String(serverPort) },
  };
}

function main(): void {
  const mode = process.argv[2] as Mode | undefined;
  if (mode === undefined || !MODES.includes(mode)) {
    throw new Error(
      `Usage: node scripts/dev-runner.ts <${MODES.join("|")}> [--${SERVER_MODES.join("|--")}]`,
    );
  }
  const serverMode = readServerMode(process.argv[3]);
  process.on("SIGINT", () => stopAll(0));
  process.on("SIGTERM", () => stopAll(0));

  const token = process.env.TEAMDUST_TOKEN ?? NodeCrypto.randomBytes(24).toString("base64url");
  const webUrl = `http://localhost:${webPort}/#token=${token}`;

  switch (mode) {
    case "dev":
      start(serverTask(token, serverMode));
      start(webTask());
      console.log(`[dev] ${serverMode} mode. Open ${webUrl}`);
      return;
    case "dev:server":
      start(serverTask(token, serverMode));
      console.log(
        `[dev] ${serverMode} server on 127.0.0.1:${serverPort}. Web clients open ${webUrl}`,
      );
      return;
    case "dev:web":
      start(webTask());
      console.log(`[dev] Web on http://localhost:${webPort}.`);
      return;
    case "dev:desktop":
      runOnce({
        name: "electron download",
        command: "pnpm",
        args: ["run", "ensure:electron"],
        cwd: NodePath.join(repoRoot, "apps/desktop"),
      });
      runOnce({
        name: "desktop build",
        command: "pnpm",
        args: ["build"],
        cwd: repoRoot,
      });
      start({
        name: "desktop",
        command: "pnpm",
        args: ["start"],
        cwd: NodePath.join(repoRoot, "apps/desktop"),
        env: { TEAMDUST_MODE: serverMode },
        unsetEnv: ["ELECTRON_RUN_AS_NODE"],
      });
      return;
  }
}

main();
