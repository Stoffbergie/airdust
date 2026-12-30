import { createContext, useContext } from "react";

import type { ApproveDraftInput, DraftApproval, DraftPatch } from "./draftActions.ts";
import type { AgentDraftDetailView, InboxItem, JumpTo } from "./workspaceTypes.ts";

/** What agents wrote that waits for the person, and what can be done with it. */
export interface WaitingDrafts {
  readonly drafts: ReadonlyArray<AgentDraftDetailView>;
  readonly onUpdateDraft: (patch: DraftPatch) => Promise<boolean>;
  readonly onDiscardDraft: (inboxId: string) => void;
  readonly onApproveDraft: (input: ApproveDraftInput) => Promise<DraftApproval>;
  readonly onNavigateCitation: JumpTo;
}

/** The drafts for whichever chat is on screen, however it was opened. */
export const WaitingDraftsContext = createContext<WaitingDrafts | undefined>(undefined);

/** Whether a row of the inbox opens a chat: one with a message, or with a draft that waits in it. */
export function opensChat(item: InboxItem | null | undefined): boolean {
  return item?.kind === "channel" || (item?.kind === "agent" && item.channelId !== undefined);
}

/** Opens the row of a draft on the thread that the draft goes in. */
export function placeDraftRow(
  item: InboxItem | null,
  drafts: ReadonlyArray<AgentDraftDetailView>,
): InboxItem | null {
  if (item?.kind !== "agent") return item;
  const threadParentId = drafts.find(({ inboxId }) => inboxId === item.id)?.threadParentId;
  return threadParentId === undefined ? item : { ...item, threadParentId };
}

/** The draft that waited longest in a chat, or in one of its threads. */
export function useChatDraft(channelId: string, parentId: string | undefined) {
  const waiting = useContext(WaitingDraftsContext);
  const draft = waiting?.drafts.findLast(
    (entry) =>
      entry.kind === "chat" &&
      entry.isWaiting === true &&
      entry.channelId === channelId &&
      entry.threadParentId === parentId,
  );
  return waiting === undefined || draft === undefined ? undefined : { ...waiting, draft };
}
