import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcClient, RpcSerialization } from "effect/rpc";
import type { RpcClientError } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as Socket from "effect/socket/Socket";

import { TeamdustRpcGroup } from "@teamdust/contracts";

import { resolveSocketUrl } from "./connection.ts";

export class MissingConnectionError extends Schema.TaggedError<MissingConnectionError>()(
  "MissingConnectionError",
  {},
) {
  override get message(): string {
    return "No server connection. Open Teamdust from the desktop app or from the link printed by pnpm dev:fake.";
  }
}

export type TeamdustRpcClient = RpcClient.FromGroup<
  typeof TeamdustRpcGroup,
  RpcClientError.RpcClientError
>;

export class TeamdustClient extends Context.Service<TeamdustClient, TeamdustRpcClient>()(
  "@teamdust/web/rpc/client/TeamdustClient",
) {}

const PING_TIMEOUT = "30 seconds";
const PING_INTERVAL = "30 seconds";

const layerProtocol = Layer.unwrap(
  Effect.gen(function* () {
    const socketUrl = resolveSocketUrl();
    if (socketUrl === null) return yield* new MissingConnectionError();
    return Layer.effect(
      RpcClient.Protocol,
      RpcClient.makeProtocolSocket({
        retryTransientErrors: true,
        pingInterval: PING_INTERVAL,
        pingTimeout: PING_TIMEOUT,
      }),
    ).pipe(
      Layer.provide(
        Layer.mergeAll(
          Socket.layerWebSocket(socketUrl).pipe(
            Layer.provide(Socket.layerWebSocketConstructorGlobal),
          ),
          RpcSerialization.layerJson,
        ),
      ),
    );
  }),
);

export const layer = Layer.effect(TeamdustClient, RpcClient.make(TeamdustRpcGroup)).pipe(
  Layer.provide(layerProtocol),
);
