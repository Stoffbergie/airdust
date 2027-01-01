// @effect-diagnostics nodeBuiltinImport:off globalFetch:off
import * as NodeCrypto from "node:crypto";

import type { CallRelay } from "@airdust/contracts";

import { asRecord, asRecords, asString } from "../../../formats/jsonValue.ts";
import type { TeamsAuthSession } from "../teamsApi.ts";
import { assertTeamsResponse, pinnedTeamsFetch } from "../teamsHttp.ts";

const TOKENS_URL = "https://teams.microsoft.com/trap/tokens";
const WORLD_HOST = "worldaz.relay.teams.microsoft.com";
const EUROPE_HOST = "euaz.relay.teams.microsoft.com";

function buildTraceId(): string {
  const [trace, parent] = [16, 8].map((size) => NodeCrypto.randomBytes(size).toString("hex"));
  return `00-${trace}-${parent}-01`;
}

/** Asks for the servers a call goes through when two sides cannot reach each other directly. */
export async function fetchCallRelays(session: TeamsAuthSession): Promise<Array<CallRelay>> {
  const response = await pinnedTeamsFetch(
    TOKENS_URL,
    {
      headers: {
        "X-Skypetoken": session.skypeToken,
        "api-version": "2",
        traceparent: buildTraceId(),
        Accept: "application/json",
      },
    },
    fetch,
  );
  assertTeamsResponse("call relays", response);
  const host = /^(?:eu|emea)/i.test(session.region) ? EUROPE_HOST : WORLD_HOST;
  const relays = asRecords(asRecord(await response.json())["tokens"])
    .map((token) => ({
      urls: [`turn:${host}:3478?transport=udp`, `turns:${host}:443?transport=tcp`],
      username: asString(token["username"]),
      credential: asString(token["password"]),
    }))
    .filter(({ username, credential }) => username !== "" && credential !== "");
  return [...relays, { urls: [`stun:${host}:3478`] }];
}
