// @effect-diagnostics globalDate:off
import { KnownFailure } from "@airdust/shared/app/knownFailure";

import type { DaemonRpcContext } from "../../server/DaemonRpcHandlers.ts";
import { str } from "../../server/rpcHelpers.ts";
import { readVoiceTextChoice, saveVoiceTextChoice } from "./store/voiceTextChoice.ts";

type RpcHandler = (ctx: DaemonRpcContext, p: Record<string, unknown>) => unknown;

/** Voice messages as text, on a Mac that can write them out. */
export const VOICE_RPC_HANDLERS: Record<string, RpcHandler> = {
  "voiceTexts.get": ({ store }) => ({ isOn: readVoiceTextChoice(store.db)?.isOn ?? null }),
  "voiceTexts.choose": (ctx, p) => {
    if (readVoiceTextChoice(ctx.store.db) === undefined) {
      throw new KnownFailure("This Mac cannot write out voice messages now");
    }
    saveVoiceTextChoice(ctx.store.db, { isOn: p["isOn"] === true, fromMs: Date.now() });
    ctx.store.bumpRevision();
    ctx.onMutate();
    return { ok: true };
  },
  "voiceTexts.write": async ({ voice }, p) => ({
    ok: (await voice?.writeAsked({ itemId: str(p, "itemId"), partId: str(p, "partId") })) === true,
  }),
};
