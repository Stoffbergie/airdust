// @effect-diagnostics globalTimers:off
import { createContext, useContext, useEffect, useState } from "react";

import type { AgentDraftDetailView, InboxItem, JumpTo } from "../../../workspace/workspaceTypes.ts";
import type {
  ApproveDraftInput,
  AskForChanges,
  DraftApproval,
  DraftPatch,
} from "../../agents/drafts/draftActions.ts";
import { isPutAway } from "../../inbox/inboxItems.ts";

const UNDO_MS = 8_000;

/** What agents wrote that waits for the person, and what can be done with it. */
export interface WaitingDrafts {
  readonly drafts: ReadonlyArray<AgentDraftDetailView>;
  /** The draft whose row is open in the inbox, which goes before others in the same chat. */
  readonly openedId: string | undefined;
  /** Whether the open chat counts as read, and so does a draft in it. A row marks itself. */
  readonly isChatRead: boolean;
  readonly onUpdateDraft: (patch: DraftPatch) => Promise<boolean>;
  readonly onAskForChanges: AskForChanges;
  /**
   * Returns whether the chat has to say that it was discarded, as no row in the list does. Calls
   * `onBack` when the draft was brought back from the list.
   */
  readonly onDiscardDraft: (inboxId: string, onBack: () => void) => Promise<boolean>;
  readonly onRestoreDraft: (inboxId: string) => Promise<boolean>;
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

/**
 * Has the row of a chat stand for a draft that opens in the same place, at the time of whichever is
 * newest. A draft for another thread keeps a row of its own, as does any after the oldest. The
 * oldest does so too while it is open there: joining it would swap what somebody is writing in.
 */
export function joinDraftRows(
  items: ReadonlyArray<InboxItem>,
  openDraftId: string | null,
): ReadonlyArray<InboxItem> {
  const placeOf = (item: InboxItem) => `${item.channelId ?? ""} ${item.threadParentId ?? ""}`;
  const open = items.filter((item) => opensChat(item) && !isPutAway(item));
  const chats = new Map(
    open.filter(({ kind }) => kind === "channel").map((item) => [placeOf(item), item]),
  );
  const drafts = new Map(
    open
      .filter((item) => item.kind === "agent" && chats.has(placeOf(item)))
      .toSorted((a, b) => b.arrivedAt - a.arrivedAt)
      .map((item) => [placeOf(item), item]),
  );
  const joined = new Set<string>();
  return items.flatMap((item) => {
    const place = placeOf(item);
    const chat = chats.get(place);
    const draft = drafts.get(place);
    if (chat === undefined || draft === undefined || draft.id === openDraftId) return [item];
    if (item !== chat && item !== draft) return [item];
    if (joined.has(place)) return [];
    joined.add(place);
    const { group, time } = item;
    const unread = chat.unread || draft.unread;
    return [
      { ...chat, group, time, unread, draftId: draft.id, draftText: draft.snippet, isVoice: false },
    ];
  });
}

/** Keeps the draft that was just discarded in a chat, for as long as Undo is offered there. */
export function useDiscardedDraft() {
  const waiting = useContext(WaitingDraftsContext);
  const [discardedId, setDiscardedId] = useState<string>();
  useEffect(() => {
    if (discardedId === undefined) return undefined;
    const timer = setTimeout(() => setDiscardedId(undefined), UNDO_MS);
    return () => clearTimeout(timer);
  }, [discardedId]);
  const endNotice = (inboxId: string) => setDiscardedId((id) => (id === inboxId ? undefined : id));
  const discard = async (inboxId: string) => {
    const hasToSay = await waiting?.onDiscardDraft(inboxId, () => endNotice(inboxId));
    if (hasToSay === true) setDiscardedId(inboxId);
  };
  const restore = async (inboxId: string) => {
    if ((await waiting?.onRestoreDraft(inboxId)) === true) endNotice(inboxId);
  };
  return { discardedId, discard, restore };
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
