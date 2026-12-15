import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { ServerConfig } from "../config.ts";
import * as FakeTeamsService from "./FakeTeamsService.ts";
import * as LiveTeamsService from "./LiveTeamsService.ts";

export const layer = Layer.unwrap(
  Effect.gen(function* () {
    const config = yield* ServerConfig;
    return config.mode === "fake" ? FakeTeamsService.layer : LiveTeamsService.layer;
  }),
);
