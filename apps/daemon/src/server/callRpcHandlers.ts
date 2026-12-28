import * as Schema from "effect/Schema";

import { AnswerCallOfferInput, JoinMeetingInput, PrepareCallInput } from "@airdust/contracts";

import { readMeetingPlace } from "../adapters/teams/calls/meetingPlace.ts";
import { readPersonPictureUrl } from "../store/personPictures.ts";
import { callHost } from "./CallHost.ts";
import type { DaemonRpcContext } from "./DaemonRpcHandlers.ts";
import { requireActiveAccountId } from "./rpcHelpers.ts";

type RpcHandler = (ctx: DaemonRpcContext, p: Record<string, unknown>) => unknown;

const decodePrepare = Schema.decodeUnknownSync(PrepareCallInput);
const decodeJoin = Schema.decodeUnknownSync(JoinMeetingInput);
const decodeAnswer = Schema.decodeUnknownSync(AnswerCallOfferInput);

/** Handlers for the call the window is in. The call itself lives in `CallHost`. */
export const CALL_RPC_HANDLERS: Record<string, RpcHandler> = {
  "calls.prepare": async (ctx, p) => {
    const { callId } = decodePrepare(p);
    if (ctx.mode !== "live") throw new Error("Sample data has no calls");
    if (!ctx.store.allowSend) throw new Error("Turn on sending first");
    const accountId = requireActiveAccountId(ctx.store, p);
    const findPicture = (personId: string) =>
      readPersonPictureUrl(ctx.store.db, accountId, personId);
    return { relays: await callHost.prepare(callId, accountId, findPicture) };
  },
  "calls.join": async (_ctx, p) => {
    const { callId, joinUrl, sdp } = decodeJoin(p);
    const place = readMeetingPlace(joinUrl);
    if (place === undefined) throw new Error("This link does not say where the meeting is");
    await callHost.requireTeamsCall(callId).join(place, sdp);
    return { ok: true };
  },
  "calls.answer": async (_ctx, p) => {
    const { callId, sdp } = decodeAnswer(p);
    await callHost.requireTeamsCall(callId).answer(sdp);
    return { ok: true };
  },
};
