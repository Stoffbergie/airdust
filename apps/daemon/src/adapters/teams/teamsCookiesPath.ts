// @effect-diagnostics nodeBuiltinImport:off
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

/** Where Teams 2 keeps its sign-ins. */
export const DEFAULT_TEAMS_COOKIES = NodePath.join(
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
