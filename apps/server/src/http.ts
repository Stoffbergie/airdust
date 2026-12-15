import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { HttpRouter, HttpServerResponse } from "effect/http";

import * as ServerConfig from "./config.ts";

/** Unauthenticated loopback readiness check reporting mode and pid. */
export const layerHealth = Layer.unwrap(
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    const body = { ok: true, mode: config.mode, pid: process.pid };
    return HttpRouter.add("GET", "/health", HttpServerResponse.jsonUnsafe(body));
  }),
);
