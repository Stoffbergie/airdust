import * as Schema from "effect/Schema";

import { FeedbackReport, FeedbackTrace } from "@airdust/contracts";

import type { DaemonRpcContext } from "../../server/DaemonRpcHandlers.ts";
import { str } from "../../server/rpcHelpers.ts";
import { buildTrace } from "./buildTrace.ts";
import { holdSteps, releaseSteps } from "./traceRecorder.ts";

type RpcHandler = (ctx: DaemonRpcContext, p: Record<string, unknown>) => unknown;

const decodeReport = Schema.decodeUnknownSync(FeedbackReport, { onExcessProperty: "error" });
const decodeTrace = Schema.decodeUnknownSync(FeedbackTrace, { onExcessProperty: "error" });

/** Lets the window look at, send and follow reports. */
export const FEEDBACK_RPC_HANDLERS: Record<string, RpcHandler> = {
  "feedback.hold": () => {
    holdSteps();
    return { ok: true };
  },
  "feedback.release": () => {
    releaseSteps();
    return { ok: true };
  },
  "feedback.prepare": (ctx, p) => buildTrace(ctx, { window: p["window"], steps: p["steps"] }),
  "feedback.send": async (ctx, p) => {
    const kept = await ctx.feedback.send(decodeReport(p["report"]));
    releaseSteps();
    return kept;
  },
  "feedback.list": (ctx, p) => ctx.feedback.list(p["isLooking"] === true, ctx.daemonVersion),
  "feedback.takeBack": (ctx, p) => ctx.feedback.takeBack(str(p, "id")),
  "feedback.reopen": (ctx, p) => ctx.feedback.reopen(str(p, "id"), decodeTrace(p["trace"])),
  "feedback.markSeen": (ctx, p) => {
    ctx.feedback.markSeen(str(p, "id"), ctx.daemonVersion);
    return { ok: true };
  },
};
