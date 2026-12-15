import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { ServerConfig } from "../../config.ts";
import * as FakeCallService from "./FakeCallService.ts";
import * as LiveCallService from "./LiveCallService.ts";

export const layer = Layer.unwrap(
  Effect.gen(function* () {
    const config = yield* ServerConfig;
    return config.mode === "fake" ? FakeCallService.layer : LiveCallService.layer;
  }),
);
