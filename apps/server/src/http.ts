import * as Effect from "effect/Effect";
import { HttpRouter, HttpServerResponse } from "effect/http";
import * as Layer from "effect/Layer";

import * as ServerConfig from "./config.ts";

/** Unauthenticated loopback readiness check reporting owner kind, mode, and pid. */
export const layerHealth = Layer.unwrap(
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    const body = { ok: true, owner: config.owner, mode: config.mode, pid: process.pid };
    return HttpRouter.add("GET", "/health", HttpServerResponse.jsonUnsafe(body));
  }),
);
