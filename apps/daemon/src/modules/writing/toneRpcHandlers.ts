import type { DaemonRpcContext } from "../../server/DaemonRpcHandlers.ts";
import { str } from "../../server/rpcHelpers.ts";
import { changeKeptTone, findKeptTones } from "./store/keptTones.ts";

type RpcHandler = (ctx: DaemonRpcContext, p: Record<string, unknown>) => unknown;

/** Calls for what the person said about how they talk to someone, which only the window makes. */
export const TONE_RPC_HANDLERS: Record<string, RpcHandler> = {
  "tones.find": (ctx, p) => {
    const receivers = Array.isArray(p["receivers"]) ? p["receivers"].map(String) : [];
    return findKeptTones(ctx.store, {
      accountId: str(p, "accountId") || undefined,
      receivers,
    });
  },
  "tones.change": (ctx, p) => {
    changeKeptTone(ctx.store, {
      accountId: str(p, "accountId"),
      receiver: str(p, "receiver"),
      words: str(p, "words"),
    });
    return { ok: true };
  },
};
