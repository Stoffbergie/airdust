import * as Effect from "effect/Effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";

import { hasLaunchToken } from "../auth/launchToken.ts";
import * as ServerConfig from "../config.ts";
import { probeLocalTeamsAccess, unlockTeamsKeychain } from "./tokenStore.ts";

function isAuthorized(
  request: HttpServerRequest.HttpServerRequest,
  expectedToken: string,
): boolean {
  if (request.headers.origin !== undefined) return false;
  const url = HttpServerRequest.toURL(request);
  return Option.isSome(url) && hasLaunchToken(url.value, expectedToken);
}

/** Authenticated loopback endpoints letting the desktop shell query and unlock local Teams access. */
export const layerSetupRoutes = Layer.unwrap(
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    const expectedToken = Redacted.value(config.token);

    const probeRoute = HttpRouter.add(
      "GET",
      "/setup/teams",
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        if (!isAuthorized(request, expectedToken)) {
          return HttpServerResponse.empty({ status: 401 });
        }
        if (config.mode === "fake") {
          return HttpServerResponse.jsonUnsafe({ teamsData: "readable", keychainCached: true });
        }
        return HttpServerResponse.jsonUnsafe(probeLocalTeamsAccess());
      }),
    );

    const unlockRoute = HttpRouter.add(
      "POST",
      "/setup/unlock-keychain",
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        if (!isAuthorized(request, expectedToken)) {
          return HttpServerResponse.empty({ status: 401 });
        }
        if (config.mode === "fake") {
          return HttpServerResponse.jsonUnsafe({ ok: true, error: null });
        }
        const result = yield* Effect.promise(() => unlockTeamsKeychain());
        return HttpServerResponse.jsonUnsafe(result);
      }),
    );

    return Layer.mergeAll(probeRoute, unlockRoute);
  }),
);
