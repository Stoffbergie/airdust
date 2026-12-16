// @effect-diagnostics nodeBuiltinImport:off globalConsole:off
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { hasDeveloperIdSignature } from "./lib/signing.ts";

const LOG_PREFIX = "install:mac";
const DEFAULT_TARGET = "/Applications/Airdust.app";
const DEFAULT_SOURCE = NodePath.join(import.meta.dirname, "../release/mac-arm64/Airdust.app");

function run(name: string, command: string, args: ReadonlyArray<string>): void {
  console.log(`[${LOG_PREFIX}] ${name}`);
  const result = NodeChildProcess.spawnSync(command, args, { stdio: "inherit" });
  if (result.status !== 0) throw new Error(`${name} failed.`);
}

function quitRunningApp(): void {
  NodeChildProcess.spawnSync(
    "osascript",
    ["-e", 'tell application id "dev.stoff.airdust" to quit'],
    {
      stdio: "ignore",
    },
  );
  NodeChildProcess.spawnSync("pkill", ["-f", "Contents/Resources/daemon/airdustd"], {
    stdio: "ignore",
  });
}

function main(): void {
  const sourceIdx = process.argv.indexOf("--source");
  const sourceApp =
    sourceIdx >= 0 ? (process.argv[sourceIdx + 1] ?? DEFAULT_SOURCE) : DEFAULT_SOURCE;
  const targetIdx = process.argv.indexOf("--target");
  const targetApp =
    targetIdx >= 0 ? (process.argv[targetIdx + 1] ?? DEFAULT_TARGET) : DEFAULT_TARGET;
  const noLaunch = process.argv.includes("--no-launch");

  if (!NodeFS.existsSync(sourceApp)) {
    throw new Error(`App bundle not found at ${sourceApp}. Run pnpm run build:desktop first.`);
  }
  quitRunningApp();
  NodeFS.rmSync(targetApp, { recursive: true, force: true });
  run(`install ${NodePath.basename(targetApp)}`, "ditto", [sourceApp, targetApp]);
  if (hasDeveloperIdSignature(targetApp)) {
    console.log(`[${LOG_PREFIX}] Preserved Developer ID signature on ${targetApp}.`);
  }
  if (!noLaunch) {
    run("launch Airdust", "open", [targetApp]);
  }
}

main();
