// @effect-diagnostics nodeBuiltinImport:off globalConsole:off -- Plain Node build script for the standalone UI-less Teamdust Helper.app bundle.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

const PRODUCT_NAME = "Teamdust Helper";
const HELPER_BUNDLE_ID = "dev.stoff.teamdust.helper";

const repoRoot = NodePath.join(import.meta.dirname, "..");
const desktopDirectory = NodePath.join(repoRoot, "apps/desktop");
const releaseDirectory = NodePath.join(repoRoot, "release");

function run(name: string, command: string, args: ReadonlyArray<string>, cwd = repoRoot): void {
  console.log(`[build:helper] ${name}`);
  const result = NodeChildProcess.spawnSync(command, args, { cwd, stdio: "inherit" });
  if (result.status !== 0) throw new Error(`${name} failed.`);
}

function readVersion(): string {
  const pkg = JSON.parse(
    NodeFS.readFileSync(NodePath.join(desktopDirectory, "package.json"), "utf8"),
  ) as { readonly version?: string };
  return String(pkg.version ?? "2.0.0");
}

function infoPlist(version: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>en</string>
  <key>CFBundleExecutable</key>
  <string>teamdust-helper</string>
  <key>CFBundleIdentifier</key>
  <string>${HELPER_BUNDLE_ID}</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleName</key>
  <string>${PRODUCT_NAME}</string>
  <key>CFBundleDisplayName</key>
  <string>${PRODUCT_NAME}</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>${version}</string>
  <key>CFBundleVersion</key>
  <string>${version}</string>
  <key>LSMinimumSystemVersion</key>
  <string>14.0</string>
  <key>LSUIElement</key>
  <true/>
</dict>
</plist>
`;
}

function main(): void {
  const version = readVersion();
  run("generate CLI manifest", "pnpm", ["run", "generate:cli-manifest"]);
  run("build server bundle", "pnpm", ["--filter", "@teamdust/server", "build"]);
  run(
    "build native Rust CLI and helper",
    "cargo",
    ["build", "--release"],
    NodePath.join(repoRoot, "apps/mcp-pipe"),
  );

  const arch = process.arch === "arm64" ? "mac-arm64" : `mac-${process.arch}`;
  const outRoot = NodePath.join(releaseDirectory, arch);
  const appBundle = NodePath.join(outRoot, `${PRODUCT_NAME}.app`);
  const macosDir = NodePath.join(appBundle, "Contents", "MacOS");
  const resourcesDir = NodePath.join(appBundle, "Contents", "Resources");
  const serverDir = NodePath.join(resourcesDir, "server");
  const cliDir = NodePath.join(resourcesDir, "cli");

  NodeFS.rmSync(appBundle, { recursive: true, force: true });
  NodeFS.mkdirSync(macosDir, { recursive: true });
  NodeFS.mkdirSync(serverDir, { recursive: true });
  NodeFS.mkdirSync(cliDir, { recursive: true });

  NodeFS.writeFileSync(
    NodePath.join(appBundle, "Contents", "Info.plist"),
    infoPlist(version),
    "utf8",
  );

  const rustRelease = NodePath.join(repoRoot, "apps/mcp-pipe/target/release");
  NodeFS.copyFileSync(
    NodePath.join(rustRelease, "teamdust-helper"),
    NodePath.join(macosDir, "teamdust-helper"),
  );
  NodeFS.chmodSync(NodePath.join(macosDir, "teamdust-helper"), 0o755);

  NodeFS.copyFileSync(NodePath.join(rustRelease, "teamdust"), NodePath.join(cliDir, "teamdust"));
  NodeFS.chmodSync(NodePath.join(cliDir, "teamdust"), 0o755);

  const serverDist = NodePath.join(repoRoot, "apps/server/dist");
  for (const entry of NodeFS.readdirSync(serverDist)) {
    if (entry.endsWith(".map")) continue;
    NodeFS.copyFileSync(NodePath.join(serverDist, entry), NodePath.join(serverDir, entry));
  }

  console.log(`[build:helper] built ${appBundle}`);
}

main();
