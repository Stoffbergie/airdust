// @effect-diagnostics nodeBuiltinImport:off globalConsole:off
import * as NodeSea from "node:sea";

import * as Schema from "effect/Schema";

import { AccountId, ActionGroup, SendPolicy, SourceKind } from "@airdust/contracts";
import { toAccountIndexKey } from "@airdust/shared/accountKey";

import { registerApps } from "./adapters/registerApps.ts";
import { DaemonServer } from "./server/DaemonServer.ts";
import { waitForPreviousDaemonExit } from "./server/instanceLock.ts";
import { prepareDataDir } from "./server/prepareDataDir.ts";

const decodeAccountId = Schema.decodeSync(AccountId);

/** Describes daemon protocol capabilities and canonical key format. */
export function describeDaemonScaffold(): {
  readonly sources: ReadonlyArray<string>;
  readonly groups: ReadonlyArray<string>;
  readonly sendPolicies: ReadonlyArray<string>;
  readonly sampleIndexKey: string;
} {
  return {
    sources: SourceKind.literals,
    groups: ActionGroup.literals,
    sendPolicies: SendPolicy.literals,
    sampleIndexKey: toAccountIndexKey(decodeAccountId("mail:scaffold")),
  };
}

function parseDaemonMode(raw: string | undefined): "live" | "local-fixtures" | undefined {
  if (raw === undefined || raw === "") {
    return undefined;
  }
  if (raw === "live" || raw === "local-fixtures") {
    return raw;
  }
  if (raw === "fake") {
    return "local-fixtures";
  }
  console.error(
    `Invalid AIRDUST_MODE="${raw}". Expected "live", "local-fixtures", or "fake". Refusing to start.`,
  );
  process.exit(1);
}

async function runDaemonCli(): Promise<void> {
  if (process.argv.includes("--scaffold")) {
    console.log(JSON.stringify(describeDaemonScaffold()));
    return;
  }
  const mode = parseDaemonMode(process.env["AIRDUST_MODE"]);
  const shutdown = (): void => {
    void server.stop().finally(() => {
      process.exit(0);
    });
  };
  registerApps();
  const dataDir = prepareDataDir(process.env["AIRDUST_DATA_DIR"]);
  await waitForPreviousDaemonExit(dataDir);
  const server = new DaemonServer({
    dataDir,
    port: process.env["AIRDUST_PORT"] !== undefined ? Number(process.env["AIRDUST_PORT"]) : 4318,
    mode,
    allowSend: process.env["AIRDUST_ALLOW_SEND"] === "1",
    allowWriteback: process.env["AIRDUST_ALLOW_WRITEBACK"] === "1",
    uiToken: process.env["AIRDUST_UI_TOKEN"],
    confirmToken: process.env["AIRDUST_CONFIRM_TOKEN"],
    requireHostConfirmation: process.env["AIRDUST_REQUIRE_CONFIRMATION"] === "1",
    onShutdownRequest: shutdown,
  });
  const bound = await server.start();
  console.log(
    JSON.stringify({
      event: "airdustd.ready",
      port: bound.port,
      socketPath: bound.socketPath,
      mode: server.runtime.mode,
      ...server.runtime.store.safety,
    }),
  );
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

if (import.meta.main || NodeSea.isSea()) {
  void runDaemonCli();
}
