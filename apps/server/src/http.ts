import * as Effect from "effect/Effect";
import { HttpRouter, HttpServerResponse } from "effect/http";
import * as Layer from "effect/Layer";

import * as ServerConfig from "./config.ts";
import { layerSetupRoutes } from "./teams/SetupRoutes.ts";

/** Unauthenticated loopback readiness check plus authenticated desktop setup endpoints. */
export const layerHealth = Layer.mergeAll(
  Layer.unwrap(
    Effect.gen(function* () {
      const config = yield* ServerConfig.ServerConfig;
      const body = { ok: true, owner: config.owner, mode: config.mode, pid: process.pid };
      return HttpRouter.add("GET", "/health", HttpServerResponse.jsonUnsafe(body));
    }),
  ),
  layerSetupRoutes,
);
