import * as Schema from "effect/Schema";

import { OutOfOffice, OwnStatus } from "@airdust/contracts";

import type { DaemonRpcContext } from "../../server/DaemonRpcHandlers.ts";

type RpcHandler = (ctx: DaemonRpcContext, p: Record<string, unknown>) => unknown;

const decodeStatus = Schema.decodeUnknownSync(OwnStatus);
const decodeOutOfOffice = Schema.decodeUnknownSync(OutOfOffice);

/** RPC methods for what others see of the owner. */
export const OWN_PRESENCE_RPC_HANDLERS: Record<string, RpcHandler> = {
  "ownPresence.setStatus": (ctx, p) => {
    ctx.connectivity.ownPresence.setStatus(decodeStatus(p));
    return { ok: true };
  },
  "ownPresence.clearStatus": (ctx) => {
    ctx.connectivity.ownPresence.setStatus(undefined);
    return { ok: true };
  },
  /** The app calls this when the Mac goes to sleep. */
  "ownPresence.leave": async (ctx) => {
    await ctx.connectivity.ownPresence.leave();
    return { ok: true };
  },
  "ownPresence.setOutOfOffice": (ctx, p) => {
    ctx.connectivity.ownPresence.setOutOfOffice(decodeOutOfOffice(p));
    return { ok: true };
  },
  "ownPresence.clearOutOfOffice": (ctx) => {
    ctx.connectivity.ownPresence.setOutOfOffice(undefined);
    return { ok: true };
  },
};
