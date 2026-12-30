import * as Schema from "effect/Schema";

import {
  AnswerCallInput,
  JoinCallInput,
  MuteCallInput,
  NoteCallInput,
  PrepareCallInput,
  ShowPictureInput,
  WatchCallInput,
} from "@airdust/contracts";
import { KnownFailure } from "@airdust/shared/knownFailure";

import { logCall, logCallFailure, logCallNote } from "../adapters/teams/calls/callLog.ts";
import { aimAtMeeting, aimAtPerson, type CallTarget } from "../adapters/teams/calls/callTarget.ts";
import { readMeeting } from "../adapters/teams/calls/meeting.ts";
import { type Callee, canCallPerson, OutgoingCall } from "../adapters/teams/calls/OutgoingCall.ts";
import { readPersonPictureUrl } from "../store/personPictures.ts";
import { callHost } from "./CallHost.ts";
import type { DaemonRpcContext } from "./DaemonRpcHandlers.ts";
import { requireActiveAccountId } from "./rpcHelpers.ts";

type RpcHandler = (ctx: DaemonRpcContext, p: Record<string, unknown>) => unknown;

const decodePrepare = Schema.decodeUnknownSync(PrepareCallInput);
const decodeMute = Schema.decodeUnknownSync(MuteCallInput);
const decodeJoin = Schema.decodeUnknownSync(JoinCallInput);
const decodeShow = Schema.decodeUnknownSync(ShowPictureInput);
const decodeWatch = Schema.decodeUnknownSync(WatchCallInput);
const decodeAnswer = Schema.decodeUnknownSync(AnswerCallInput);
const decodeNote = Schema.decodeUnknownSync(NoteCallInput);

function findRefusal(requireAllowed: () => void): string | undefined {
  try {
    requireAllowed();
    return undefined;
  } catch (error) {
    return error instanceof Error ? error.message : "Airdust may not send";
  }
}

/** What a call goes to: the person who is called, or else the meeting that a link joins. */
function readTarget(joinUrl: string, callee: Callee | undefined): CallTarget {
  if (callee !== undefined) {
    if (!canCallPerson(callee.id)) throw new KnownFailure("Airdust cannot call this person");
    return aimAtPerson(new OutgoingCall(callee));
  }
  const meeting = readMeeting(joinUrl);
  if (meeting === undefined) throw new KnownFailure("This link does not join a Teams meeting");
  return aimAtMeeting(meeting);
}

/** Handlers for the call the window is in. The call itself lives in `CallHost`. */
export const CALL_RPC_HANDLERS: Record<string, RpcHandler> = {
  "calls.prepare": async (ctx, p) => {
    const { callId, joinUrl, callee } = decodePrepare(p);
    if (ctx.mode !== "live") throw new KnownFailure("Sample data has no calls");
    const requireAllowed = () => {
      if (!ctx.store.allowSend) throw new KnownFailure("Turn on sending first");
      return requireActiveAccountId(ctx.store, p);
    };
    const problem = findRefusal(requireAllowed);
    if (problem !== undefined) return { relays: [], problem };
    const accountId = requireAllowed();
    const target = readTarget(joinUrl, callee);
    const findPicture = (personId: string) =>
      readPersonPictureUrl(ctx.store.db, accountId, personId);
    const call = callHost.openTeamsCall(callId, accountId, { findPicture, requireAllowed });
    logCall("starts");
    return {
      relays: await logCallFailure("prepare", () => call.prepare(target)),
    };
  },
  "calls.join": async (_ctx, p) => {
    const { callId, sdp, isMuted } = decodeJoin(p);
    const call = callHost.requireTeamsCall(callId);
    const isMuteTold = await logCallFailure("join", () => call.join(sdp, isMuted));
    return { isMuteTold };
  },
  "calls.mute": async (_ctx, p) => {
    const { callId, isMuted } = decodeMute(p);
    await callHost.requireTeamsCall(callId).mute(isMuted);
    return { ok: true };
  },
  "calls.show": async (_ctx, p) => {
    const picture = decodeShow(p);
    await callHost.requireTeamsCall(picture.callId).show(picture);
    return { ok: true };
  },
  "calls.watch": (_ctx, p) => {
    const { callId, pictures } = decodeWatch(p);
    callHost.requireTeamsCall(callId).watch(pictures);
    return { ok: true };
  },
  "calls.answer": async (_ctx, p) => {
    const { callId, sdp } = decodeAnswer(p);
    const call = callHost.requireTeamsCall(callId);
    await logCallFailure("answer Teams", () => call.answer(sdp));
    return { ok: true };
  },
  "calls.note": (_ctx, p) => {
    logCallNote(decodeNote(p).note);
    return { ok: true };
  },
};
