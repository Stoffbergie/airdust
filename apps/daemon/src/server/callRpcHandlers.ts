import * as Schema from "effect/Schema";

import {
  AnswerCallInput,
  JoinCallInput,
  MuteCallInput,
  PrepareCallInput,
} from "@airdust/contracts";

import { readMeeting } from "../adapters/teams/calls/meeting.ts";
import { readPersonPictureUrl } from "../store/personPictures.ts";
import { callHost } from "./CallHost.ts";
import type { DaemonRpcContext } from "./DaemonRpcHandlers.ts";
import { requireActiveAccountId } from "./rpcHelpers.ts";

type RpcHandler = (ctx: DaemonRpcContext, p: Record<string, unknown>) => unknown;

const decodePrepare = Schema.decodeUnknownSync(PrepareCallInput);
const decodeMute = Schema.decodeUnknownSync(MuteCallInput);
const decodeJoin = Schema.decodeUnknownSync(JoinCallInput);
const decodeAnswer = Schema.decodeUnknownSync(AnswerCallInput);

/** Handlers for the call the window is in. The call itself lives in `CallHost`. */
export const CALL_RPC_HANDLERS: Record<string, RpcHandler> = {
  "calls.prepare": async (ctx, p) => {
    const { callId, joinUrl } = decodePrepare(p);
    if (ctx.mode !== "live") throw new Error("Sample data has no calls");
    if (!ctx.store.allowSend) throw new Error("Turn on sending first");
    const accountId = requireActiveAccountId(ctx.store, p);
    const meeting = readMeeting(joinUrl);
    if (meeting === undefined) throw new Error("This link does not join a Teams meeting");
    const findPicture = (personId: string) =>
      readPersonPictureUrl(ctx.store.db, accountId, personId);
    const call = callHost.openTeamsCall(callId, accountId, findPicture);
    return { relays: await call.prepare(meeting) };
  },
  "calls.join": async (_ctx, p) => {
    const { callId, sdp, isMuted } = decodeJoin(p);
    await callHost.requireTeamsCall(callId).join(sdp, isMuted);
    return { ok: true };
  },
  "calls.mute": async (_ctx, p) => {
    const { callId, isMuted } = decodeMute(p);
    await callHost.requireTeamsCall(callId).mute(isMuted);
    return { ok: true };
  },
  "calls.answer": async (_ctx, p) => {
    const { callId, sdp } = decodeAnswer(p);
    await callHost.requireTeamsCall(callId).answer(sdp);
    return { ok: true };
  },
};
