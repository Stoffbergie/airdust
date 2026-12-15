// @effect-diagnostics nodeBuiltinImport:off globalConsole:off globalDate:off -- A plain Node build script that reports to its terminal.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { buildUpdatePack, sha256File } from "../apps/desktop/src/updates/updatePack.ts";
import { buildIcns } from "./lib/icon.ts";
import {
  configuredDeveloperIdentity,
  configuredNotaryCredentials,
  electronBuilderMacIdentity,
  signBundleWithLocalIdentity,
} from "./lib/signing.ts";

const PRODUCT_NAME = "Teamdust";
const APP_ID = "dev.stoff.teamdust";
const RELEASE_OWNER = "Stoffbergie";
const RELEASE_REPO = "teamdust";

const AFTER_PACK_SOURCE = `const childProcess = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
exports.default = async function afterPack(context) {
  const app = path.join(context.appOutDir, context.packager.appInfo.productFilename + ".app");
  fs.rmSync(path.join(app, "Contents", "Resources", "default_app.asar"), { force: true });
  childProcess.execFileSync("xattr", ["-cr", app]);
};
`;

const repoRoot = NodePath.join(import.meta.dirname, "..");
const desktopDirectory = NodePath.join(repoRoot, "apps/desktop");
const releaseDirectory = NodePath.join(repoRoot, "release");
const stageDirectory = NodePath.join(releaseDirectory, "stage");
const stageResources = NodePath.join(stageDirectory, "resources");
const electronDirectory = NodePath.join(desktopDirectory, "node_modules/electron");
const entitlementsPath = NodePath.join(desktopDirectory, "resources/entitlements.mac.plist");

function run(name: string, command: string, args: ReadonlyArray<string>, cwd = repoRoot): void {
  console.log(`[build:desktop] ${name}`);
  const result = NodeChildProcess.spawnSync(command, args, { cwd, stdio: "inherit" });
  if (result.status !== 0) throw new Error(`${name} failed.`);
}

function readJson(path: string): Record<string, unknown> {
  return JSON.parse(NodeFS.readFileSync(path, "utf8")) as Record<string, unknown>;
}

function writeJson(path: string, value: unknown): void {
  NodeFS.writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}

function copyReleaseUpdaterArtifacts(packDirectory: string): void {
  for (const entry of NodeFS.readdirSync(packDirectory)) {
    if (entry === "latest-mac.yml" || entry.endsWith(".zip") || entry.endsWith(".blockmap")) {
      NodeFS.copyFileSync(
        NodePath.join(packDirectory, entry),
        NodePath.join(releaseDirectory, entry),
      );
    }
  }
}

/**
 * Builds `Teamdust.app` under `release/`. Pass `--release` to also produce the GitHub Releases
 * auto-update archive (`Teamdust-<version>-arm64.zip`, `.blockmap`, `latest-mac.yml`), the
 * version-independent `.pack.zst` update pack, and `update-arm64.json`.
 */
function main(): void {
  const releaseMode = process.argv.includes("--release");
  const developerIdentity = configuredDeveloperIdentity();
  const notaryCredentials = configuredNotaryCredentials();
  if (notaryCredentials !== null && developerIdentity === null) {
    throw new Error(
      "APPLE_SIGNING_IDENTITY must be set when Apple notarization credentials are set.",
    );
  }

  run("generate CLI manifest", "pnpm", ["run", "generate:cli-manifest"]);
  run("build server, web and desktop", "pnpm", ["run", "build"]);
  const cliManifest = NodePath.join(repoRoot, "apps/mcp-pipe/Cargo.toml");
  const cliBinary = NodePath.join(repoRoot, "apps/mcp-pipe/target/release/teamdust");
  run("build native CLI and helper binaries", "cargo", [
    "build",
    "--release",
    "--locked",
    "--manifest-path",
    cliManifest,
  ]);
  if (!NodeFS.existsSync(NodePath.join(electronDirectory, "dist"))) {
    run("fetch the Electron runtime", "pnpm", ["run", "ensure:electron"], desktopDirectory);
  }
  NodeFS.rmSync(releaseDirectory, { recursive: true, force: true });
  NodeFS.mkdirSync(stageResources, { recursive: true });
  NodeFS.cpSync(
    NodePath.join(desktopDirectory, "dist-electron"),
    NodePath.join(stageDirectory, "dist-electron"),
    { recursive: true },
  );
  const desktopPackage = readJson(NodePath.join(desktopDirectory, "package.json"));
  const electronVersion = String(
    readJson(NodePath.join(electronDirectory, "package.json")).version,
  );
  const version = String(desktopPackage.version ?? "2.0.0");
  writeJson(NodePath.join(stageDirectory, "package.json"), {
    name: "teamdust",
    productName: PRODUCT_NAME,
    version,
    description: "Fast, keyboard-first Microsoft Teams desktop client for macOS.",
    main: "dist-electron/main.cjs",
  });
  const icon = NodePath.join(stageResources, "icon.icns");
  buildIcns(
    NodePath.join(desktopDirectory, "resources/icon.png"),
    icon,
    stageResources,
    "build:desktop",
  );
  const packDirectory = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "teamdust-pack-"));
  const afterPackPath = NodePath.join(stageDirectory, "after-pack.cjs");
  NodeFS.writeFileSync(afterPackPath, AFTER_PACK_SOURCE);
  const configPath = NodePath.join(stageDirectory, "electron-builder.json");
  writeJson(configPath, {
    appId: APP_ID,
    productName: PRODUCT_NAME,
    artifactName: "Teamdust-${version}-${arch}.${ext}",
    electronVersion,
    electronDist: NodePath.join(electronDirectory, "dist"),
    directories: { output: packDirectory, buildResources: stageResources },
    files: ["dist-electron/**/*", "!dist-electron/**/*.map", "package.json"],
    extraResources: [
      {
        from: NodePath.join(repoRoot, "apps/server/dist"),
        to: "server",
        filter: ["**/*.mjs"],
      },
      { from: cliBinary, to: "cli/teamdust" },
      { from: NodePath.join(repoRoot, "apps/web/dist"), to: "web", filter: ["**/*", "!**/*.map"] },
      { from: NodePath.join(repoRoot, "LICENSE"), to: "LICENSE" },
      { from: NodePath.join(electronDirectory, "dist/LICENSE"), to: "LICENSE.electron" },
      {
        from: NodePath.join(electronDirectory, "dist/LICENSES.chromium.html"),
        to: "LICENSES.chromium.html",
      },
    ],
    asar: true,
    forceCodeSigning: developerIdentity !== null,
    npmRebuild: false,
    nodeGypRebuild: false,
    publish: releaseMode
      ? [{ provider: "github", owner: RELEASE_OWNER, repo: RELEASE_REPO, releaseType: "release" }]
      : null,
    afterPack: afterPackPath,
    mac: {
      target: releaseMode ? [{ target: "zip", arch: ["arm64"] }] : [{ target: "dir" }],
      icon,
      identity: developerIdentity === null ? "-" : electronBuilderMacIdentity(developerIdentity),
      hardenedRuntime: developerIdentity !== null,
      gatekeeperAssess: false,
      ...(developerIdentity === null
        ? {}
        : {
            entitlements: entitlementsPath,
            entitlementsInherit: entitlementsPath,
          }),
      category: "public.app-category.productivity",
    },
  });
  run(
    "package with electron-builder",
    "pnpm",
    [
      "exec",
      "electron-builder",
      "--mac",
      "--publish",
      "never",
      "--projectDir",
      stageDirectory,
      "--config",
      configPath,
    ],
    desktopDirectory,
  );
  const packedIn = NodeFS.readdirSync(packDirectory)
    .filter((entry) => entry.startsWith("mac"))
    .find((entry) => NodeFS.existsSync(NodePath.join(packDirectory, entry, `${PRODUCT_NAME}.app`)));
  NodeFS.rmSync(stageDirectory, { recursive: true, force: true });
  if (packedIn === undefined) throw new Error("electron-builder did not produce Teamdust.app.");
  signBundleWithLocalIdentity(
    NodePath.join(packDirectory, packedIn, `${PRODUCT_NAME}.app`),
    "build:desktop",
  );
  const appPath = NodePath.join(releaseDirectory, packedIn, `${PRODUCT_NAME}.app`);
  NodeFS.mkdirSync(NodePath.dirname(appPath), { recursive: true });
  run("move the app into release", "ditto", [
    NodePath.join(packDirectory, packedIn, `${PRODUCT_NAME}.app`),
    appPath,
  ]);
  if (releaseMode) {
    copyReleaseUpdaterArtifacts(packDirectory);
    const zipFileName = `Teamdust-${version}-arm64.zip`;
    const zipPath = NodePath.join(releaseDirectory, zipFileName);
    const packFileName = `Teamdust-${version}-arm64.pack.zst`;
    const packPath = NodePath.join(releaseDirectory, packFileName);
    const pack = buildUpdatePack({
      newAppPath: appPath,
      pristineElectronPath: NodePath.join(electronDirectory, "dist", "Electron.app"),
      version,
      electronVersion,
      outPackPath: packPath,
    });
    console.log(
      `[build:desktop] Built ${packPath} (${(pack.size / 1_000_000).toFixed(2)} MB; reused=${pack.reusedFiles}, patched=${pack.patchedFiles}, shipped=${pack.shippedFiles})`,
    );
    writeJson(NodePath.join(releaseDirectory, "update-arm64.json"), {
      version,
      releaseDate: new Date().toISOString(),
      electronVersion,
      pack: {
        url: packFileName,
        size: pack.size,
        sha256: pack.sha256,
      },
      zip: {
        url: zipFileName,
        size: NodeFS.statSync(zipPath).size,
        sha256: sha256File(zipPath),
      },
    });
  }
  NodeFS.rmSync(packDirectory, { recursive: true, force: true });
  console.log(`[build:desktop] Built ${appPath}`);
}

main();
