// @effect-diagnostics-next-line nodeBuiltinImport:off -- NodeHttpServer takes a Node server factory.
import * as NodeHttp from "node:http";

import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import type { ServerBootstrap } from "@teamdust/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { HttpRouter } from "effect/http";

import * as ServerConfig from "./config.ts";
import { layerHealth } from "./http.ts";
import * as LocalActivity from "./localAccess/LocalActivity.ts";
import * as LocalConnections from "./localAccess/LocalConnections.ts";
import * as LocalUndos from "./localAccess/LocalUndos.ts";
import * as LocalEndpoint from "./localAccess/localEndpoint.ts";
import * as ServerActivity from "./serverActivity.ts";
import * as CacheDb from "./store/CacheDb.ts";
import * as CallService from "./teams/calling/CallService.ts";
import * as TeamsLayer from "./teams/TeamsLayer.ts";
import * as ThemesLive from "./themes/ThemesLive.ts";
import * as Ws from "./ws.ts";

const layerCoreServices = Layer.mergeAll(
  TeamsLayer.layer,
  CallService.layer,
  ThemesLive.layer,
  LocalConnections.layer,
  LocalActivity.layer,
  LocalUndos.layer,
).pipe(Layer.provideMerge(CacheDb.layer));

const layerHttpServer = Layer.unwrap(
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    return NodeHttpServer.layer(() => NodeHttp.createServer(), {
      host: config.host,
      port: config.port,
    });
  }),
);

const layerRoutes = HttpRouter.serve(Layer.mergeAll(Ws.layer, LocalEndpoint.layer, layerHealth), {
  disableLogger: true,
});

export const layer = (
  bootstrap: ServerBootstrap | undefined,
  options?: ServerConfig.ServerRuntimeOptions,
) =>
  layerRoutes.pipe(
    Layer.provide(layerCoreServices),
    Layer.provide(layerHttpServer),
    Layer.provideMerge(ServerActivity.layer),
    Layer.provideMerge(ServerConfig.layer(bootstrap, options)),
  );
