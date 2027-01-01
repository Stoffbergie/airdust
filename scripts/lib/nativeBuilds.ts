// @effect-diagnostics nodeBuiltinImport:off globalConsole:off
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { runCommand } from "./signing.ts";

const LOG_PREFIX = "build:desktop";
const repoRoot = NodePath.join(import.meta.dirname, "../..");
const daemonDir = NodePath.join(repoRoot, "apps/daemon");
const calendarHelperDir = NodePath.join(repoRoot, "apps/calendar-helper");

function buildDaemonSeaBinary(): string {
  const entry = NodePath.join(daemonDir, "dist/bin.mjs");
  const outBin = NodePath.join(daemonDir, "dist/airdustd");
  const strippedNode = NodePath.join(daemonDir, "dist/node");
  const seaConfig = NodePath.join(daemonDir, "dist/sea-config.json");
  NodeFS.rmSync(outBin, { force: true });
  NodeFS.writeFileSync(
    seaConfig,
    JSON.stringify({
      main: entry,
      mainFormat: "module",
      output: outBin,
      executable: strippedNode,
      disableExperimentalSEAWarning: true,
      useCodeCache: true,
      execArgv: ["--v8-pool-size=1"],
      assets: { "searchLaneWorker.mjs": NodePath.join(daemonDir, "dist/searchLaneWorker.mjs") },
    }),
  );
  try {
    runCommand(
      "leave the names of internal functions out of Node",
      "strip",
      ["-x", "-o", strippedNode, process.execPath],
      LOG_PREFIX,
    );
    runCommand(
      "build standalone Node 26 SEA daemon (airdustd)",
      process.execPath,
      ["--build-sea", seaConfig],
      LOG_PREFIX,
    );
  } finally {
    NodeFS.rmSync(strippedNode, { force: true });
  }
  NodeFS.chmodSync(outBin, 0o755);
  return outBin;
}

/** Runs beside the other builds and prints its output in one piece, once it is done. */
async function runAlongside(
  name: string,
  command: string,
  args: ReadonlyArray<string>,
): Promise<void> {
  const startedAt = performance.now();
  const child = NodeChildProcess.spawn(command, args, {
    cwd: repoRoot,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const chunks: Array<Buffer> = [];
  child.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
  child.stderr.on("data", (chunk: Buffer) => chunks.push(chunk));
  const status = await new Promise<number | null>((resolve, reject) => {
    child.on("error", reject);
    child.on("close", resolve);
  });
  const seconds = ((performance.now() - startedAt) / 1000).toFixed(1);
  console.log(`[${LOG_PREFIX}] ${name} (${seconds} s)\n${Buffer.concat(chunks).toString("utf8")}`);
  if (status !== 0) throw new Error(`${name} failed.`);
}

/** Builds everything that goes into the app, side by side. */
export async function buildNativeArtifacts(): Promise<{
  readonly daemonBin: string;
  readonly cliBin: string;
  readonly helperBin: string;
}> {
  const buildSwift = (name: string, packageDir: string) =>
    runAlongside(name, "swift", ["build", "-c", "release", "--package-path", packageDir]);
  const builds = [
    runAlongside("build daemon, web, and desktop bundles", "pnpm", ["run", "build"]).then(
      buildDaemonSeaBinary,
    ),
    runAlongside("build Rust CLI binary", "cargo", [
      "build",
      "--release",
      "--locked",
      "--manifest-path",
      NodePath.join(repoRoot, "apps/cli/Cargo.toml"),
    ]),
    buildSwift("build Swift EventKit calendar helper", calendarHelperDir),
    buildSwift("build Swift voice helper", NodePath.join(repoRoot, "apps/voice-helper")),
    buildSwift("build Swift WhatsApp helper", NodePath.join(repoRoot, "apps/whatsapp-helper")),
    buildSwift("build Swift notifier", NodePath.join(repoRoot, "apps/notifier")),
  ] as const;
  await Promise.allSettled(builds);
  const [daemonBin] = await Promise.all(builds);
  return {
    daemonBin,
    cliBin: NodePath.join(repoRoot, "apps/cli/target/release/airdust"),
    helperBin: NodePath.join(calendarHelperDir, ".build/release/airdust-calendar-helper"),
  };
}
