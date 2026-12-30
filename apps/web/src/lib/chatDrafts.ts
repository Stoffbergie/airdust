import { createContext, useContext } from "react";

import type { ApproveDraftInput, DraftApproval, DraftPatch } from "./draftActions.ts";
import type { AgentDraftDetailView, InboxItem, JumpTo } from "./workspaceTypes.ts";

/** What agents wrote that waits for the person, and what can be done with it. */
export interface WaitingDrafts {
  readonly drafts: ReadonlyArray<AgentDraftDetailView>;
  /** The draft whose row is open in the inbox, which goes before others in the same chat. */
  readonly openedId: string | undefined;
  /** Whether the open chat counts as read, and so does a draft in it. A row marks itself. */
  readonly isChatRead: boolean;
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
  item: InboxItem,
  drafts: ReadonlyArray<AgentDraftDetailView>,
): InboxItem {
  if (item.kind !== "agent") return item;
  const threadParentId = drafts.find(({ inboxId }) => inboxId === item.id)?.threadParentId;
  return threadParentId === undefined ? item : { ...item, threadParentId };
}

/** The draft for a chat, or for one of its threads: the one that was opened, or the oldest. */
export function useChatDraft(channelId: string, parentId: string | undefined) {
  const waiting = useContext(WaitingDraftsContext);
  if (waiting === undefined) return undefined;
  const here = waiting.drafts.filter(
    (entry) =>
      entry.kind === "chat" && entry.channelId === channelId && entry.threadParentId === parentId,
  );
  const [oldest] = here
    .filter(({ isWaiting }) => isWaiting === true)
    .toSorted((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0));
  const draft = here.find(({ inboxId }) => inboxId === waiting.openedId) ?? oldest;
  return draft && { ...waiting, draft };
}
