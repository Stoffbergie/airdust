// @effect-diagnostics-next-line nodeBuiltinImport:off -- NodeHttpServer takes a Node server factory.
import * as NodeHttp from "node:http";

import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import type { ServerBootstrap } from "@teamdust/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { HttpRouter } from "effect/http";

import * as ServerConfig from "./config.ts";
import { layerHealth } from "./http.ts";
import * as CacheDb from "./store/CacheDb.ts";
import * as TeamsLayer from "./teams/TeamsLayer.ts";
import * as ThemesLive from "./themes/ThemesLive.ts";
import * as Ws from "./ws.ts";

const layerCoreServices = Layer.mergeAll(TeamsLayer.layer, ThemesLive.layer).pipe(
  Layer.provideMerge(CacheDb.layer),
);

const layerHttpServer = Layer.unwrap(
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    return NodeHttpServer.layer(() => NodeHttp.createServer(), {
      host: config.host,
      port: config.port,
    });
  }),
);

const layerRoutes = HttpRouter.serve(Layer.mergeAll(Ws.layer, layerHealth), {
  disableLogger: true,
});

export const layer = (bootstrap: ServerBootstrap | undefined) =>
  layerRoutes.pipe(
    Layer.provide(layerCoreServices),
    Layer.provide(layerHttpServer),
    Layer.provideMerge(ServerConfig.layer(bootstrap)),
  );
