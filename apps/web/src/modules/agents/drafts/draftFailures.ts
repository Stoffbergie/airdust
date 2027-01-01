// @effect-diagnostics globalTimers:off
import { useEffect } from "react";

import type { AgentDraftDetailView } from "@airdust/contracts";

import { endTold } from "../../../window/headerNotices.ts";
import { type FailureNotice, showFailureNotice } from "../../../window/notices.ts";
import { readRowName } from "../../../window/rowNotices.ts";
import type { InboxItem } from "../../../workspace/workspaceTypes.ts";

/** How long a draft that was deleted gets to leave the list before its failure moves. */
const LEAVES_WITHIN_MS = 300;

/** What a failure needs to know of a draft: its id, and whom it is for. */
export type DraftRow = Pick<InboxItem, "id" | "sender" | "snippet">;

let waitingIds: ReadonlySet<string> = new Set();

function lineId(inboxId: string): string {
  return `draft-failure-${inboxId}`;
}

/** Says in the header of the page on screen why a draft that is not open was not approved. */
export function showDraftFailure(item: DraftRow, notice: FailureNotice): void {
  showFailureNotice({ ...notice, text: `${readRowName(item)}: ${notice.text}` }, lineId(item.id), {
    outlivesWindow: true,
  });
}

/** Moves the failure of a draft that was just left there, unless the draft itself is gone. */
export function moveDraftFailure(item: DraftRow, notice: FailureNotice): void {
  setTimeout(() => {
    if (waitingIds.has(item.id)) showDraftFailure(item, notice);
  }, LEAVES_WITHIN_MS);
}

export function hideDraftFailure(inboxId: string): void {
  endTold(lineId(inboxId));
}

/** Takes away what failed with a draft once that draft was sent or deleted. */
export function useDraftFailureEnd(drafts: ReadonlyArray<AgentDraftDetailView>): void {
  useEffect(() => {
    const nextIds = new Set(drafts.map(({ inboxId }) => inboxId));
    for (const inboxId of waitingIds) if (!nextIds.has(inboxId)) hideDraftFailure(inboxId);
    waitingIds = nextIds;
  }, [drafts]);
}
