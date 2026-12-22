// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import type { AgentConnectResult } from "@airdust/contracts";

const CLI_NAME = "airdust";

function findCliPath(): string {
  const packagedPath = NodePath.resolve(NodePath.dirname(process.execPath), "../cli", CLI_NAME);
  const buildDir = NodePath.resolve(NodePath.dirname(process.argv[1] ?? "."), "../../cli/target");
  const candidates = [
    packagedPath,
    NodePath.join(buildDir, "release", CLI_NAME),
    NodePath.join(buildDir, "debug", CLI_NAME),
  ];
  return candidates.find((path) => NodeFS.existsSync(path)) ?? CLI_NAME;
}

/** Locates the command an assistant must run to reach this daemon. */
export function describeAgentSetup(
  dataDir: string,
): Pick<AgentConnectResult, "command" | "socketPath"> {
  return {
    command: findCliPath(),
    socketPath: NodePath.resolve(dataDir, "d.sock"),
  };
}
