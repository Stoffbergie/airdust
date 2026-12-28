// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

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
