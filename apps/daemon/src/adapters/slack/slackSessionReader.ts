// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

const SLACK_PATHS: ReadonlyArray<{ readonly flavor: "dmg" | "app-store"; readonly root: string }> =
  [
    {
      flavor: "dmg",
      root: NodePath.join(NodeOS.homedir(), "Library", "Application Support", "Slack"),
    },
    {
      flavor: "app-store",
      root: NodePath.join(
        NodeOS.homedir(),
        "Library",
        "Containers",
        "com.tinyspeck.slackmacgap",
        "Data",
        "Library",
        "Application Support",
        "Slack",
      ),
    },
  ];

/** Checks whether a macOS Slack Desktop profile exists on disk without reading the Keychain. */
export function detectSlackInstallFlavor(slackRoot?: string): "dmg" | "app-store" | undefined {
  if (slackRoot !== undefined) {
    return NodeFS.existsSync(slackRoot) ? "dmg" : undefined;
  }
  for (const candidate of SLACK_PATHS) {
    if (NodeFS.existsSync(candidate.root)) {
      return candidate.flavor;
    }
  }
  return undefined;
}
