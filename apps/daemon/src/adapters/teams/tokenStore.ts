// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

const DEFAULT_TEAMS_COOKIES = NodePath.join(
  NodeOS.homedir(),
  "Library",
  "Containers",
  "com.microsoft.teams2",
  "Data",
  "Library",
  "Application Support",
  "Microsoft",
  "MSTeams",
  "EBWebView",
  "WV2Profile_tfw",
  "Cookies",
);

/** Checks whether a local macOS Teams 2 cookie store exists without triggering a Keychain prompt. */
export function hasTeamsLocalProfile(cookiesPath = DEFAULT_TEAMS_COOKIES): boolean {
  return NodeFS.existsSync(cookiesPath);
}
