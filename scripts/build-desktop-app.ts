// @effect-diagnostics nodeBuiltinImport:off globalConsole:off
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { buildIcns } from "./lib/icon.ts";
import { assembleNotifierApp, buildDockTilePlugin } from "./lib/notifierApp.ts";
import {
  configuredDeveloperIdentity,
  configuredNotaryCredentials,
  electronBuilderMacIdentity,
  notarizeAndStapleApp,
} from "./lib/signing.ts";

const PRODUCT_NAME = "Airdust";
const APP_ID = "dev.stoff.airdust";

const repoRoot = NodePath.join(import.meta.dirname, "..");
const desktopDir = NodePath.join(repoRoot, "apps/desktop");
const daemonDir = NodePath.join(repoRoot, "apps/daemon");
const notifierDir = NodePath.join(repoRoot, "apps/notifier");
const releaseDir = NodePath.join(repoRoot, "release");
const stageDir = NodePath.join(releaseDir, "stage");
const stageResources = NodePath.join(stageDir, "resources");
const stagedNotifierApp = NodePath.join(stageDir, "notifier/Airdust.app");
const stagedDockTilePlugin = NodePath.join(stageDir, "dock-tile/AirdustDockTile.plugin");
const electronDir = NodePath.join(desktopDir, "node_modules/electron");
const entitlementsMac = NodePath.join(desktopDir, "resources/entitlements.mac.plist");

/** The seal of the bundle around them covers these, so signing each one only costs a call to Apple. */
const SEALED_FILES_WITHOUT_CODE = "\\.(pak|asar|js|dat|bin|nib|icns|png|jpg|webp|woff2)$";

const AFTER_PACK_SOURCE = `const cp = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
exports.default = async function afterPack(context) {
  const app = path.join(context.appOutDir, context.packager.appInfo.productFilename + ".app");
  fs.rmSync(path.join(app, "Contents", "Resources", "default_app.asar"), { force: true });
  cp.execFileSync("xattr", ["-cr", app]);
};
`;

function run(name: string, command: string, args: ReadonlyArray<string>, cwd = repoRoot): void {
  console.log(`[build:desktop] ${name}`);
  const result = NodeChildProcess.spawnSync(command, args, { cwd, stdio: "inherit" });
  if (result.status !== 0) throw new Error(`${name} failed.`);
}

function readJson(filePath: string): Record<string, unknown> {
  return JSON.parse(NodeFS.readFileSync(filePath, "utf8")) as Record<string, unknown>;
}

function writeJson(filePath: string, value: unknown): void {
  NodeFS.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`);
}

function buildDaemonSeaBinary(): string {
  const entry = NodePath.join(daemonDir, "dist/bin.mjs");
  const outBin = NodePath.join(daemonDir, "dist/airdustd");
  const strippedNode = NodePath.join(daemonDir, "dist/node");
  const seaConfig = NodePath.join(daemonDir, "dist/sea-config.json");
  NodeFS.rmSync(outBin, { force: true });
  writeJson(seaConfig, {
    main: entry,
    mainFormat: "module",
    output: outBin,
    executable: strippedNode,
    disableExperimentalSEAWarning: true,
    useCodeCache: true,
    execArgv: ["--v8-pool-size=1"],
    assets: { "searchLaneWorker.mjs": NodePath.join(daemonDir, "dist/searchLaneWorker.mjs") },
  });
  try {
    run("leave the names of internal functions out of Node", "strip", [
      "-x",
      "-o",
      strippedNode,
      process.execPath,
    ]);
    run("build standalone Node 26 SEA daemon (airdustd)", process.execPath, [
      "--build-sea",
      seaConfig,
    ]);
  } finally {
    NodeFS.rmSync(strippedNode, { force: true });
  }
  NodeFS.chmodSync(outBin, 0o755);
  return outBin;
}

function buildNativeArtifacts(): {
  readonly daemonBin: string;
  readonly cliBin: string;
  readonly helperBin: string;
} {
  run("build daemon, web, and desktop bundles", "pnpm", ["run", "build"]);
  const daemonBin = buildDaemonSeaBinary();
  run("build Rust CLI binary", "cargo", [
    "build",
    "--release",
    "--locked",
    "--manifest-path",
    NodePath.join(repoRoot, "apps/cli/Cargo.toml"),
  ]);
  run("build Swift EventKit calendar helper", "swift", [
    "build",
    "-c",
    "release",
    "--package-path",
    NodePath.join(repoRoot, "apps/calendar-helper"),
  ]);
  const voiceDir = NodePath.join(repoRoot, "apps/voice-helper");
  run("build Swift voice helper", "swift", ["build", "-c", "release", "--package-path", voiceDir]);
  run("build Swift notifier", "swift", ["build", "-c", "release", "--package-path", notifierDir]);
  return {
    daemonBin,
    cliBin: NodePath.join(repoRoot, "apps/cli/target/release/airdust"),
    helperBin: NodePath.join(
      repoRoot,
      "apps/calendar-helper/.build/release/airdust-calendar-helper",
    ),
  };
}

function buildExtraResources(artifacts: {
  readonly daemonBin: string;
  readonly cliBin: string;
  readonly helperBin: string;
}) {
  return [
    { from: artifacts.daemonBin, to: "daemon/airdustd" },
    { from: artifacts.cliBin, to: "cli/airdust" },
    { from: artifacts.helperBin, to: "calendar-helper/airdust-calendar-helper" },
    {
      from: NodePath.join(repoRoot, "apps/voice-helper/.build/release/airdust-voice-helper"),
      to: "voice-helper/airdust-voice-helper",
    },
    { from: stagedNotifierApp, to: "notifier/Airdust.app" },
    { from: NodePath.join(repoRoot, "apps/web/dist"), to: "web", filter: ["**/*", "!**/*.map"] },
    { from: NodePath.join(desktopDir, "resources"), to: "icons", filter: ["icon-*.png"] },
    { from: NodePath.join(repoRoot, "LICENSE"), to: "LICENSE" },
  ];
}

const MAC_EXTEND_INFO = {
  NSDockTilePlugIn: "AirdustDockTile.plugin",
  NSCalendarsUsageDescription:
    "Airdust reads your local Apple Calendars to show meetings and RSVP conflicts.",
  NSCalendarsFullAccessUsageDescription:
    "Airdust reads and updates your local Apple Calendars to keep your schedule in sync.",
  NSRemindersUsageDescription:
    "Airdust ticks off, moves and deletes reminders when you do so in Airdust.",
  NSRemindersFullAccessUsageDescription:
    "Airdust ticks off, moves and deletes reminders when you do so in Airdust.",
  NSCameraUsageDescription:
    "Airdust shows you your own picture before a call and sends it to the call, once you turn the camera on.",
  NSMicrophoneUsageDescription:
    "Airdust lets the people in a call hear you, once you turn the microphone on.",
  NSAudioCaptureUsageDescription:
    "Airdust sends the sound of your Mac to a call when you share it with your screen.",
};

function buildElectronBuilderConfig(options: {
  readonly electronVersion: string;
  readonly packDir: string;
  readonly afterPackPath: string;
  readonly artifacts: {
    readonly daemonBin: string;
    readonly cliBin: string;
    readonly helperBin: string;
  };
  readonly developerIdentity: string | null;
}) {
  return {
    appId: APP_ID,
    productName: PRODUCT_NAME,
    protocols: [
      { name: "Airdust link", schemes: ["airdust"] },
      { name: "Email address", schemes: ["mailto"] },
    ],
    electronVersion: options.electronVersion,
    electronDist: NodePath.join(electronDir, "dist"),
    directories: { output: options.packDir, buildResources: stageResources },
    files: ["dist-electron/**/*", "!dist-electron/**/*.map", "package.json"],
    extraResources: buildExtraResources(options.artifacts),
    extraFiles: [{ from: stagedDockTilePlugin, to: "PlugIns/AirdustDockTile.plugin" }],
    asar: true,
    electronFuses: {
      runAsNode: false,
      enableCookieEncryption: true,
      enableNodeOptionsEnvironmentVariable: false,
      enableNodeCliInspectArguments: false,
    },
    forceCodeSigning: options.developerIdentity !== null,
    npmRebuild: false,
    nodeGypRebuild: false,
    publish: null,
    afterPack: options.afterPackPath,
    mac: {
      target: [{ target: "dir", arch: ["arm64"] }],
      category: "public.app-category.productivity",
      icon: NodePath.join(stageResources, "icon.icns"),
      hardenedRuntime: options.developerIdentity !== null,
      gatekeeperAssess: false,
      signIgnore: [SEALED_FILES_WITHOUT_CODE],
      entitlements: entitlementsMac,
      entitlementsInherit: entitlementsMac,
      identity:
        options.developerIdentity !== null
          ? electronBuilderMacIdentity(options.developerIdentity)
          : null,
      extendInfo: MAC_EXTEND_INFO,
    },
  };
}

function stageElectronApp(
  artifacts: { readonly daemonBin: string; readonly cliBin: string; readonly helperBin: string },
  developerIdentity: string | null,
): { readonly packDir: string; readonly configPath: string } {
  NodeFS.rmSync(releaseDir, { recursive: true, force: true });
  NodeFS.mkdirSync(stageResources, { recursive: true });
  NodeFS.cpSync(
    NodePath.join(desktopDir, "dist-electron"),
    NodePath.join(stageDir, "dist-electron"),
    { recursive: true },
  );
  const desktopPkg = readJson(NodePath.join(desktopDir, "package.json"));
  const electronPkg = readJson(NodePath.join(electronDir, "package.json"));
  writeJson(NodePath.join(stageDir, "package.json"), {
    name: "airdust",
    productName: PRODUCT_NAME,
    version: String(desktopPkg["version"] ?? "0.1.0"),
    description: "Fast, local-first macOS mail, chat, and calendar client.",
    main: "dist-electron/main.cjs",
    changes: Number(process.env["AIRDUST_CHANGES"] ?? 0),
  });
  buildIcns(
    NodePath.join(desktopDir, "resources/icon.png"),
    NodePath.join(stageResources, "icon.icns"),
    stageResources,
    "build:desktop",
  );
  assembleNotifierApp({
    packageDir: notifierDir,
    iconPath: NodePath.join(stageResources, "icon.icns"),
    targetApp: stagedNotifierApp,
  });
  buildDockTilePlugin({
    packageDir: notifierDir,
    targetPlugin: stagedDockTilePlugin,
    developerIdentity,
  });
  const packDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "airdust-pack-"));
  const afterPackPath = NodePath.join(stageDir, "after-pack.cjs");
  NodeFS.writeFileSync(afterPackPath, AFTER_PACK_SOURCE);
  const configPath = NodePath.join(stageDir, "electron-builder.json");
  writeJson(
    configPath,
    buildElectronBuilderConfig({
      electronVersion: String(electronPkg["version"]),
      packDir,
      afterPackPath,
      artifacts,
      developerIdentity,
    }),
  );
  return { packDir, configPath };
}

function main(): void {
  const developerIdentity = configuredDeveloperIdentity();
  const notaryCredentials = configuredNotaryCredentials();
  if (notaryCredentials !== null && developerIdentity === null) {
    throw new Error(
      "APPLE_SIGNING_IDENTITY must be set when Apple notarization credentials are set.",
    );
  }
  const artifacts = buildNativeArtifacts();
  if (!NodeFS.existsSync(NodePath.join(electronDir, "dist"))) {
    run("fetch Electron runtime", "pnpm", ["run", "ensure:electron"], desktopDir);
  }
  const { packDir, configPath } = stageElectronApp(artifacts, developerIdentity);
  const builderBin = NodePath.join(desktopDir, "node_modules/.bin/electron-builder");
  try {
    run("pack Airdust.app with electron-builder", builderBin, [
      "--mac",
      "--arm64",
      "--config",
      configPath,
      "--projectDir",
      stageDir,
    ]);
    const packedApp = NodePath.join(packDir, "mac-arm64/Airdust.app");
    const targetApp = NodePath.join(releaseDir, "mac-arm64/Airdust.app");
    NodeFS.mkdirSync(NodePath.dirname(targetApp), { recursive: true });
    run("copy Airdust.app into release/", "ditto", [packedApp, targetApp]);
    if (developerIdentity !== null) {
      notarizeAndStapleApp(targetApp, "build:desktop");
    }
  } finally {
    NodeFS.rmSync(packDir, { recursive: true, force: true });
    NodeFS.rmSync(stageDir, { recursive: true, force: true });
  }
}

main();
