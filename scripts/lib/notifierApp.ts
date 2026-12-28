// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { runCommand } from "./signing.ts";

/**
 * Puts the built Swift notifier in an app of its own, since macOS only shows notifications of an
 * app. It has the name and icon of Airdust, which is what people see on them.
 */
export function assembleNotifierApp(options: {
  readonly packageDir: string;
  readonly iconPath: string;
  readonly targetApp: string;
}): void {
  const contents = NodePath.join(options.targetApp, "Contents");
  const program = NodePath.join(contents, "MacOS/airdust-notifier");
  NodeFS.mkdirSync(NodePath.join(contents, "MacOS"), { recursive: true });
  NodeFS.mkdirSync(NodePath.join(contents, "Resources"), { recursive: true });
  NodeFS.copyFileSync(
    NodePath.join(options.packageDir, "Info.plist"),
    NodePath.join(contents, "Info.plist"),
  );
  NodeFS.copyFileSync(
    NodePath.join(options.packageDir, ".build/release/airdust-notifier"),
    program,
  );
  NodeFS.chmodSync(program, 0o755);
  NodeFS.copyFileSync(options.iconPath, NodePath.join(contents, "Resources/icon.icns"));
}

/**
 * Builds the plug-in that shows the unread number on the Dock icon while Airdust is closed. It is
 * signed here, because electron-builder signs everything in an app except its plug-ins.
 */
export function buildDockTilePlugin(options: {
  readonly packageDir: string;
  readonly targetPlugin: string;
  readonly developerIdentity: string | null;
}): void {
  const contents = NodePath.join(options.targetPlugin, "Contents");
  const source = NodePath.join(options.packageDir, "DockTile");
  NodeFS.mkdirSync(NodePath.join(contents, "MacOS"), { recursive: true });
  NodeFS.copyFileSync(NodePath.join(source, "Info.plist"), NodePath.join(contents, "Info.plist"));
  runCommand(
    "build Dock tile plug-in",
    "clang",
    [
      "-bundle",
      "-fobjc-arc",
      "-Os",
      "-Werror",
      "-arch",
      "arm64",
      "-mmacosx-version-min=14.0",
      "-framework",
      "AppKit",
      NodePath.join(source, "AirdustDockTile.m"),
      "-o",
      NodePath.join(contents, "MacOS/AirdustDockTile"),
    ],
    "build:desktop",
  );
  const signing = ["--force", "--options", "runtime"];
  if (options.developerIdentity !== null) signing.push("--timestamp");
  runCommand(
    "sign Dock tile plug-in",
    "codesign",
    [...signing, "--sign", options.developerIdentity ?? "-", options.targetPlugin],
    "build:desktop",
  );
}
