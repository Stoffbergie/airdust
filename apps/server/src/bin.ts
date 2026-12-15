// @effect-diagnostics nodeBuiltinImport:off -- Entry point parses desktop bootstrap fd and stdin lifecycle.
import * as NodeFS from "node:fs";

import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import { ServerBootstrap } from "@teamdust/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import * as Server from "./server.ts";

const BOOTSTRAP_FD_FLAG = "--bootstrap-fd";
const EXIT_ON_STDIN_CLOSE_FLAG = "--exit-on-stdin-close";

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

function start(): void {
  const argv = process.argv.slice(2);
  const bootstrap = readBootstrap(argv);
  const exitOnStdin = argv.includes(EXIT_ON_STDIN_CLOSE_FLAG);
  const lifecycle = exitOnStdin ? stdinClosed : Effect.never;

  const program = Effect.scoped(
    Layer.build(Server.layer(bootstrap)).pipe(
      Effect.flatMap((context) => Effect.provide(lifecycle, context)),
    ),
  );

  NodeRuntime.runMain(program);
}

start();
