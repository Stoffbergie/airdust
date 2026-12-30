import { useState } from "react";

import type { AwayNewsView, OutboxItemView } from "@airdust/contracts";

import { chatDraftKey, takeBackChatMessage } from "../lib/chatDelivery.ts";
import { discardOutboxWithUndo } from "../lib/networkActions.ts";
import type { useAirdustWorkspace } from "../lib/useAirdustWorkspace.ts";
import { BackOnlineView } from "./BackOnlineView.tsx";
import { OutboxSectionPane } from "./OutboxSectionPane.tsx";

type Workspace = ReturnType<typeof useAirdustWorkspace>;

function hasChatChannel(ws: Workspace, channelId: string): boolean {
  return (
    ws.channels.some((entry) => entry.id === channelId) ||
    ws.directMessages.some((entry) => entry.id === channelId)
  );
}

function canOpenOutboxTarget(ws: Workspace, item: OutboxItemView): boolean {
  return (
    (item.channelId !== undefined && hasChatChannel(ws, item.channelId)) ||
    item.inboxId !== undefined
  );
}

function openInboxItem(ws: Workspace, inboxId: string): void {
  ws.setActiveMailFolder(null);
  ws.navigateTo("inbox", inboxId);
}

function openOutboxTarget(ws: Workspace, item: OutboxItemView): void {
  if (item.channelId !== undefined && hasChatChannel(ws, item.channelId)) {
    ws.setActiveChannelId(item.channelId);
    ws.setActiveThreadParentId(item.parentId ?? null);
    ws.setSection("chats");
  } else if (item.inboxId !== undefined) {
    openInboxItem(ws, item.inboxId);
  }
}

function openNewsTarget(ws: Workspace, entry: AwayNewsView): void {
  if (entry.kind === "chat") {
    if (!hasChatChannel(ws, entry.id)) return;
    ws.setActiveChannelId(entry.id);
    ws.setActiveThreadParentId(null);
    ws.setSection("chats");
  } else if (entry.kind === "moved-event") {
    ws.navigateTo("calendar", entry.id);
  } else {
    openInboxItem(ws, entry.id);
  }
}

/** Renders either the Outbox page or the Back online summary page. */
export function OfflineSectionPane({ ws }: { readonly ws: Workspace }) {
  const [focusedOutboxId, setFocusedOutboxId] = useState<string | null>(null);
  if (ws.section !== "outbox" && focusedOutboxId !== null) {
    setFocusedOutboxId(null);
  }
  const network = ws.snapshot?.network;
  if (ws.section === "back-online") {
    return (
      <BackOnlineView
        backSince={network?.backSince}
        isSyncing={network?.state === "syncing"}
        allowSend={ws.snapshot?.allowSend ?? false}
        revision={ws.revision}
        shortcutsDisabled={ws.isComposing || ws.activeModal !== null || ws.setupStep !== null}
        canOpenOutboxItem={(item) => canOpenOutboxTarget(ws, item)}
        onEnableSend={() => void ws.setSafetyMode({ allowSend: true })}
        onEditReply={(item) => {
          if (item.source === "mail" && item.inboxId !== undefined) {
            const targetInboxId = item.inboxId;
            void (async () => {
              const ok = await ws.editHeldMail(item.id, targetInboxId);
              if (ok) openInboxItem(ws, targetInboxId);
            })();
          } else {
            setFocusedOutboxId(item.id);
            ws.setSection("outbox");
          }
        }}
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
        onOpenOutboxItem={(item) => openOutboxTarget(ws, item)}
        onOpenInOutbox={(outboxId) => {
          setFocusedOutboxId(outboxId);
          ws.setSection("outbox");
        }}
        onOpenNews={(entry) => openNewsTarget(ws, entry)}
        onOpenInbox={() => {
          ws.setAccountFilter(null);
          ws.setActiveMailFolder(null);
          ws.setSection("inbox");
        }}
      />
    );
  }
  return (
    <OutboxSectionPane
      ws={ws}
      initialSelectedId={focusedOutboxId}
      onClose={() => {
        setFocusedOutboxId(null);
        ws.setSection("inbox");
      }}
    />
  );
}
