import * as Schema from "effect/Schema";

import { InboxBefore, type InboxPutBackResult } from "@airdust/contracts";
import { KnownFailure } from "@airdust/shared/app/knownFailure";

import type { DaemonRpcContext } from "../../server/DaemonRpcHandlers.ts";
import { reopenUnsentDraft } from "../agents/store/drafts/draftApprovals.ts";
import { forgetOwedReadOfRow, oweReadOfPutAwayRow } from "../chat/reading/chatOwedReads.ts";
import { markInboxItem, recordMailMove, takeBackMailMove } from "./inboxTriageRpcHandlers.ts";
import { readInboxBefore, restoreInboxPlace } from "./store/InboxBeforeStore.ts";
import { isFlaggedChat } from "./store/InboxMutations.ts";

const decodeMoves = Schema.decodeUnknownSync(Schema.Array(InboxBefore));

function putBack(ctx: DaemonRpcContext, before: InboxBefore): void {
  const { store } = ctx;
  const { id } = before;
  const now = readInboxBefore(store, id);
  takeBackMailMove(ctx, id);
  if (now === undefined) throw new KnownFailure("That item is no longer in Airdust");
  const hasNews = now.state === "open" && now.arrivedAt > before.arrivedAt;
  const wouldPutAway = before.state !== "open" && now.state !== "deleted";
  if (hasNews || (wouldPutAway && isFlaggedChat(store, id))) return;
  restoreInboxPlace(store, before);
  if (before.state === "open") reopenUnsentDraft(store, id);
  else recordMailMove(ctx, id, before.state);
  if (before.unread) markInboxItem(ctx, { id, unread: true });
  if (before.state === "settled" || before.state === "archived") oweReadOfPutAwayRow(store, id);
  else forgetOwedReadOfRow(store, id);
  ctx.notifier?.ignore(id);
}

/**
 * Undoes moves, the last one first, each back to exactly how it was. What something newer came in
 * for stays in New. One that cannot be undone does not keep the others from coming back.
 */
export function putInboxItemsBack(
  ctx: DaemonRpcContext,
  p: Record<string, unknown>,
): InboxPutBackResult {
  const problems: Array<InboxPutBackResult["problems"][number]> = [];
  for (const before of decodeMoves(p["moves"])) {
    try {
      ctx.store.transaction(() => putBack(ctx, before));
    } catch (err) {
      if (!(err instanceof KnownFailure)) throw err;
      problems.push({ id: before.id, reason: err.message });
    }
  }
  ctx.onMutate();
  return { problems };
}
