import { toast } from "@ui-sdk/react/toast";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { OutboxItemView } from "@airdust/contracts";

import { chatDraftKey, takeBackChatMessage } from "../lib/chatDelivery.ts";
import { discardOutboxWithUndo } from "../lib/networkActions.ts";
import { type LocalDraftEntry, useLocalDrafts } from "../lib/savedDraftEntries.ts";
import type { useAirdustWorkspace } from "../lib/useAirdustWorkspace.ts";
import { toastRpcError } from "../lib/workspaceActionHelpers.ts";
import { OutboxView } from "./OutboxView.tsx";

type Workspace = ReturnType<typeof useAirdustWorkspace>;

async function canOpenInboxReply(inboxId: string): Promise<boolean> {
  try {
    const detail = await callDaemonRpc<unknown>("inbox.getItem", { id: inboxId });
    if (detail === null || detail === undefined) {
      toast("Could not open this conversation");
      return false;
    }
    return true;
  } catch (err) {
    toastRpcError(err, "Could not open this conversation");
    return false;
  }
}

function hasChatChannel(ws: Workspace, channelId: string): boolean {
  return (
    ws.channels.some((entry) => entry.id === channelId) ||
    ws.directMessages.some((entry) => entry.id === channelId)
  );
}

/** Whether a mail has a conversation to open. A new one of an agent only has the draft it was. */
function isInMail({ inboxId }: OutboxItemView): boolean {
  return inboxId !== undefined && !inboxId.startsWith("draft-");
}

/** Wires the Outbox page to live workspace state, drafts, and composer actions. */
export function OutboxSectionPane({
  ws,
  initialSelectedId = null,
  onClose,
}: {
  readonly ws: Workspace;
  readonly initialSelectedId?: string | null | undefined;
  readonly onClose?: (() => void) | undefined;
}) {
  const drafts = useLocalDrafts(ws);
  const network = ws.snapshot?.network;

  const openDraft = (draft: LocalDraftEntry) => {
    if (draft.email !== undefined) ws.openCompose(draft.email);
    else if (draft.reminderId !== undefined) void ws.openReminderReplyDraft(draft);
    else if (draft.inboxId !== undefined) {
      ws.setActiveMailFolder(null);
      ws.navigateTo("inbox", draft.inboxId);
    }
  };

  const editMail = async (item: OutboxItemView): Promise<boolean> => {
    if (item.inboxId !== undefined && !(await canOpenInboxReply(item.inboxId))) return false;
    const ok =
      item.state === "waiting"
        ? await ws.cancelOutboxItem({ outboxId: item.id, inboxId: item.inboxId, isInView: false })
        : await ws.editHeldMail(item.id, item.inboxId);
    if (ok && item.inboxId !== undefined) {
      ws.setActiveMailFolder(null);
      ws.navigateTo("inbox", item.inboxId);
    }
    return ok;
  };

  return (
    <OutboxView
      items={ws.snapshot?.outboxItems ?? []}
      drafts={drafts}
      initialSelectedId={initialSelectedId}
      isOffline={network?.state === "offline"}
      isStayingOffline={network?.isStayingOffline ?? false}
      allowSend={ws.snapshot?.allowSend ?? false}
      canEnableSend={ws.daemonMode === "live"}
      shortcutsDisabled={ws.isComposing || ws.activeModal !== null || ws.setupStep !== null}
      canOpenConversation={(item) =>
        (item.channelId !== undefined && hasChatChannel(ws, item.channelId)) || isInMail(item)
      }
      onTryNow={ws.checkNetwork}
      onStayOffline={ws.setStayOffline}
      onEnableSend={() => void ws.setSafetyMode({ allowSend: true })}
      onOpenConversation={(item) => {
        if (item.channelId !== undefined && hasChatChannel(ws, item.channelId)) {
          ws.setActiveChannelId(item.channelId);
          ws.setActiveThreadParentId(item.parentId ?? null);
          ws.setSection("chats");
        } else if (item.inboxId !== undefined) {
          ws.setActiveMailFolder(null);
          ws.navigateTo("inbox", item.inboxId);
        }
      }}
      onEditMail={editMail}
      onCancelOutbox={(item) => {
        if (item.kind === "event") {
          void discardOutboxWithUndo(item.id);
          return;
        }
        if (item.kind === "chat" && item.state !== "uncertain" && item.channelId !== undefined) {
          void takeBackChatMessage(item.id, chatDraftKey(item.channelId, item.parentId));
          return;
        }
        void ws.cancelOutboxItem({ outboxId: item.id, inboxId: item.inboxId, isInView: false });
      }}
      onOpenDraft={openDraft}
      onClose={onClose ?? (() => ws.setSection("inbox"))}
    />
  );
}
