// @effect-diagnostics nodeBuiltinImport:off -- Launch token and compile cache path come from Node builtins.
import * as NodeCrypto from "node:crypto";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { HttpClient } from "effect/http";
import * as Layer from "effect/Layer";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { ServerBootstrap, type DesktopServerConnection } from "@teamdust/contracts";
import { makeSocketUrl } from "@teamdust/shared/connectionUrl";

const READINESS_TIMEOUT = "20 seconds";
const READINESS_INTERVAL = "100 millis";
const STOP_GRACE = "5 seconds";
const LOOPBACK_HOST = "127.0.0.1";

class DesktopBackendStartError extends Schema.TaggedError<DesktopBackendStartError>()(
  "DesktopBackendStartError",
  {
    stage: Schema.Literals(["port", "bootstrap", "spawn", "readiness"]),
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `The Teamdust server could not start (${this.stage}).`;
  }
}

export class DesktopBackend extends Context.Service<
  DesktopBackend,
  { readonly connection: DesktopServerConnection }
>()("@teamdust/desktop/backend/DesktopBackend") {}

const findFreePort = Effect.callback<number, DesktopBackendStartError>((resume) => {
  const server = NodeNet.createServer();
  server.once("error", (cause) =>
    resume(Effect.fail(new DesktopBackendStartError({ stage: "port", cause }))),
  );
  server.listen(0, LOOPBACK_HOST, () => {
    const address = server.address();
    const port = typeof address === "object" && address !== null ? address.port : 0;
    server.close(() => resume(Effect.succeed(port)));
  });
});

const encodeBootstrap = Schema.encodeEffect(Schema.fromJsonString(ServerBootstrap));

const make = Effect.fn("DesktopBackend.make")(function* (options: {
  readonly executablePath: string;
  readonly serverEntryPath: string;
}) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const httpClient = yield* HttpClient.HttpClient;
  const port = yield* findFreePort;
  const token = NodeCrypto.randomBytes(32).toString("base64url");
  const bootstrapJson = yield* encodeBootstrap({ port, token }).pipe(
    Effect.mapError((cause) => new DesktopBackendStartError({ stage: "bootstrap", cause })),
  );

  const compileCacheDir = NodePath.join(
    NodeOS.homedir(),
    "Library",
    "Caches",
    "Teamdust",
    "compile-cache",
  );
  const command = ChildProcess.make(
    options.executablePath,
    [options.serverEntryPath, "--bootstrap-fd", "3", "--exit-on-stdin-close"],
    {
      env: {
        ELECTRON_RUN_AS_NODE: "1",
        NODE_COMPILE_CACHE: compileCacheDir,
        TEAMDUST_DESKTOP_SETUP: "1",
      },
      extendEnv: true,
      stdin: { stream: Stream.never },
      stdout: "inherit",
      stderr: "inherit",
      killSignal: "SIGTERM",
      forceKillAfter: STOP_GRACE,
      additionalFds: {
        fd3: { type: "input", stream: Stream.encodeText(Stream.make(`${bootstrapJson}\n`)) },
      },
    },
  );
  yield* spawner
    .spawn(command)
    .pipe(Effect.mapError((cause) => new DesktopBackendStartError({ stage: "spawn", cause })));

  const origin = `http://${LOOPBACK_HOST}:${port}`;
  yield* HttpClient.filterStatusOk(httpClient)
    .get(`${origin}/health`)
    .pipe(
      Effect.retry(Schedule.spaced(READINESS_INTERVAL)),
      Effect.timeout(READINESS_TIMEOUT),
      Effect.mapError((cause) => new DesktopBackendStartError({ stage: "readiness", cause })),
    );

  return DesktopBackend.of({ connection: { socketUrl: makeSocketUrl(origin, token) } });
});

export const layer = (options: {
  readonly executablePath: string;
  readonly serverEntryPath: string;
}) => Layer.effect(DesktopBackend, make(options));
