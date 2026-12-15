// @effect-diagnostics nodeBuiltinImport:off -- Entry point parses CLI flags, bootstrap fd, handover, and idle exit.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";

import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";

import { ServerBootstrap, type LocalEndpointOwner } from "@teamdust/contracts";

import {
  LOOPBACK_HOST,
  ServerConfig,
  resolveEngineMode,
  type ServerRuntimeOptions,
} from "./config.ts";
import { coordinateEndpointHandover } from "./localAccess/endpointHandover.ts";
import * as Server from "./server.ts";
import { ServerActivity } from "./serverActivity.ts";

const BOOTSTRAP_FD_FLAG = "--bootstrap-fd";
const EXIT_ON_STDIN_CLOSE_FLAG = "--exit-on-stdin-close";
const OWNER_FLAG = "--owner";
const IDLE_EXIT_SECONDS_FLAG = "--idle-exit-seconds";
const AUTO_PORT_FLAG = "--auto-port";

const decodeBootstrap = Schema.decodeUnknownSync(Schema.fromJsonString(ServerBootstrap));

function readBootstrap(argv: ReadonlyArray<string>): ServerBootstrap | undefined {
  const flagIndex = argv.indexOf(BOOTSTRAP_FD_FLAG);
  if (flagIndex === -1) return undefined;
  const fd = Number(argv[flagIndex + 1]);
  if (!Number.isInteger(fd) || fd < 3) {
    throw new Error(`${BOOTSTRAP_FD_FLAG} needs a descriptor of 3 or more.`);
  }
  return decodeBootstrap(NodeFS.readFileSync(fd, "utf8"));
}

function readOwnerFlag(argv: ReadonlyArray<string>): LocalEndpointOwner | undefined {
  const flagIndex = argv.indexOf(OWNER_FLAG);
  if (flagIndex === -1) return undefined;
  const value = argv[flagIndex + 1];
  if (value === "app" || value === "helper") return value;
  throw new Error(`${OWNER_FLAG} must be 'app' or 'helper'.`);
}

function readIdleExitSeconds(argv: ReadonlyArray<string>): number | undefined {
  const flagIndex = argv.indexOf(IDLE_EXIT_SECONDS_FLAG);
  if (flagIndex === -1) return undefined;
  const seconds = Number(argv[flagIndex + 1]);
  if (!Number.isInteger(seconds) || seconds < 0) {
    throw new Error(`${IDLE_EXIT_SECONDS_FLAG} needs a non-negative integer.`);
  }
  return seconds;
}

function findFreeLoopbackPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = NodeNet.createServer();
    probe.once("error", reject);
    probe.listen(0, LOOPBACK_HOST, () => {
      const address = probe.address();
      const port = typeof address === "object" && address !== null ? address.port : 0;
      probe.close((err) => {
        if (err) reject(err);
        else resolve(port);
      });
    });
  });
}

const stdinClosed = Effect.callback<void>((resume) => {
  const onExit = () => resume(Effect.void);
  process.stdin.once("end", onExit);
  process.stdin.once("close", onExit);
  process.stdin.resume();
  return Effect.sync(() => {
    process.stdin.off("end", onExit);
    process.stdin.off("close", onExit);
    process.stdin.pause();
    process.stdin.unref();
  });
});

async function start(): Promise<void> {
  const argv = process.argv.slice(2);
  const bootstrap = readBootstrap(argv);
  const ownerFlag = readOwnerFlag(argv);
  const idleExitFlag = readIdleExitSeconds(argv);
  const owner: LocalEndpointOwner =
    ownerFlag ?? (process.env.TEAMDUST_OWNER === "helper" ? "helper" : "app");
  const isFakeMode = resolveEngineMode(process.env) === "fake";

  const handover = await coordinateEndpointHandover(owner, isFakeMode);
  if (handover === "alreadyRunning") {
    return;
  }

  let port: number | undefined;
  if (bootstrap === undefined && (argv.includes(AUTO_PORT_FLAG) || owner === "helper")) {
    port = await findFreeLoopbackPort();
  }
  let token: string | undefined;
  if (bootstrap === undefined && process.env.TEAMDUST_TOKEN === undefined && owner === "helper") {
    token = NodeCrypto.randomBytes(24).toString("base64url");
  }

  const options: ServerRuntimeOptions = {
    owner,
    ...(port === undefined ? {} : { port }),
    ...(token === undefined ? {} : { token }),
    ...(idleExitFlag === undefined ? {} : { idleExitSeconds: idleExitFlag }),
  };

  const exitOnStdin = argv.includes(EXIT_ON_STDIN_CLOSE_FLAG);

  const lifecycle = Effect.gen(function* () {
    const config = yield* ServerConfig;
    const activity = yield* ServerActivity;
    const waiters: Array<Effect.Effect<void>> = [Effect.never];
    if (exitOnStdin) waiters.push(stdinClosed);
    if (config.idleExitSeconds > 0) {
      const thresholdMs = config.idleExitSeconds * 1000;
      waiters.push(
        activity.idleMillis.pipe(
          Effect.repeat({
            while: (idle) => idle < thresholdMs,
            schedule: Schedule.spaced("10 seconds"),
          }),
          Effect.asVoid,
        ),
      );
    }
    yield* Effect.raceAll(waiters);
  });

  const program = Effect.scoped(
    Layer.build(Server.layer(bootstrap, options)).pipe(
      Effect.flatMap((context) => Effect.provide(lifecycle, context)),
    ),
  );

  NodeRuntime.runMain(program);
}

void start();
