// @effect-diagnostics nodeBuiltinImport:off -- Resolves default config/data directories on startup.
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import type { EngineMode, ServerBootstrap } from "@teamdust/contracts";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";

export const LOOPBACK_HOST = "127.0.0.1";
export const DEFAULT_PORT = 4783;

export function defaultDataDir(mode: EngineMode): string {
  const base =
    process.platform === "darwin"
      ? NodePath.join(NodeOS.homedir(), "Library", "Application Support", "Teamdust")
      : NodePath.join(NodeOS.homedir(), ".config", "teamdust");
  return mode === "fake" ? NodePath.join(base, "fake") : base;
}

export class ServerConfig extends Context.Service<
  ServerConfig,
  {
    readonly host: typeof LOOPBACK_HOST;
    readonly port: number;
    readonly token: Redacted.Redacted<string>;
    readonly mode: EngineMode;
    readonly dataDir: string;
  }
>()("@teamdust/server/config/ServerConfig") {}

const readConfig = Effect.fn("ServerConfig.read")(function* (
  bootstrap: ServerBootstrap | undefined,
) {
  const mode = yield* Config.Literals(["live", "readonly", "fake"], "TEAMDUST_MODE").pipe(
    Config.withDefault<EngineMode>("live"),
  );
  const port =
    bootstrap?.port ?? (yield* Config.Port("TEAMDUST_PORT").pipe(Config.withDefault(DEFAULT_PORT)));
  const token =
    bootstrap !== undefined
      ? Redacted.make(bootstrap.token)
      : yield* Config.Redacted("TEAMDUST_TOKEN");
  const configuredDataDir = yield* Config.String("TEAMDUST_DATA_DIR").pipe(Config.withDefault(""));
  const dataDir =
    configuredDataDir.trim().length > 0 ? configuredDataDir.trim() : defaultDataDir(mode);

  return ServerConfig.of({
    host: LOOPBACK_HOST,
    port,
    token,
    mode,
    dataDir,
  });
});

export const layer = (bootstrap: ServerBootstrap | undefined) =>
  Layer.effect(ServerConfig, readConfig(bootstrap));
