import * as Schema from "effect/Schema";

import { InboxBefore, type InboxPutBackResult } from "@airdust/contracts";
import { KnownFailure } from "@airdust/shared/app/knownFailure";

import type { DaemonRpcContext } from "../../server/DaemonRpcHandlers.ts";
import { reopenUnsentDraft } from "../agents/store/drafts/draftApprovals.ts";
import { forgetOwedReadOfRow, oweReadOfPutAwayRow } from "../chat/reading/chatOwedReads.ts";
import {
  ALREADY_MOVED,
  markInboxItem,
  recordMailMove,
  takeBackMailMove,
} from "./inboxTriageRpcHandlers.ts";
import { readInboxBefore, restoreInboxPlace } from "./store/InboxBeforeStore.ts";
import { isFlaggedChat } from "./store/InboxMutations.ts";

const decodeMoves = Schema.decodeUnknownSync(Schema.Array(InboxBefore));

/** Whether an item is where it has to stay: in New with something newer, or on top with a flag. */
function hasToStay(ctx: DaemonRpcContext, now: InboxBefore, before: InboxBefore): boolean {
  if (now.state === "open" && now.arrivedAt > before.arrivedAt) return true;
  const wouldPutAway = before.state !== "open" && now.state !== "deleted";
  return wouldPutAway && isFlaggedChat(ctx.store, before.id);
}

/** Puts an item that is still here back. One that Apple Mail brings back is not moved again. */
function restoreItem(ctx: DaemonRpcContext, before: InboxBefore, isComingBack: boolean): void {
  const { store } = ctx;
  const { id, state } = before;
  restoreInboxPlace(store, before);
  if (state === "open") reopenUnsentDraft(store, id);
  else if (!isComingBack) recordMailMove(ctx, id, state, before.mailFolder);
  if (before.unread) markInboxItem(ctx, { id, unread: true });
  if (state === "settled" || state === "archived") oweReadOfPutAwayRow(store, id);
  else forgetOwedReadOfRow(store, id);
  ctx.notifier?.ignore(id);
}

/** Puts an item back. Returns why it is not there yet, for a mail that Apple Mail has to bring. */
function putBack(ctx: DaemonRpcContext, before: InboxBefore): string | undefined {
  const { id } = before;
  const now = readInboxBefore(ctx.store, id);
  const back = ctx.mailTriage?.moveBack(id, before.mailMoveId);
  if (back === "unsure") throw new KnownFailure(ALREADY_MOVED);
  const isComingBack = back === "coming";
  if (!isComingBack) takeBackMailMove(ctx, id);
  if (now !== undefined) {
    if (!hasToStay(ctx, now, before)) restoreItem(ctx, before, isComingBack);
    return undefined;
  }
  if (!isComingBack) throw new KnownFailure("That item is no longer in Airdust");
  restoreInboxPlace(ctx.store, before);
  return "On its way back from Apple Mail";
}

/**
 * Undoes moves, the last one first, each back to exactly how it was. What something newer came in
 * for stays in New. One that cannot be undone does not keep the others from coming back.
 */
export function putInboxItemsBack(
  ctx: DaemonRpcContext,
  p: Record<string, unknown>,
): InboxPutBackResult {
  const missing = new Map<string, string>();
  for (const before of decodeMoves(p["moves"])) {
    try {
      const reason = ctx.store.transaction(() => putBack(ctx, before));
      if (reason !== undefined) missing.set(before.id, reason);
    } catch (err) {
      if (!(err instanceof KnownFailure)) throw err;
      missing.set(before.id, err.message);
    }
  }
  ctx.onMutate();
  return { missing: [...missing].map(([id, reason]) => ({ id, reason })) };
}
