import { AgentsView } from "./components/AgentsView.tsx";
import { AppOverlays } from "./components/AppOverlays.tsx";
import { CalendarAgendaView } from "./components/CalendarAgendaView.tsx";
import { ChatStreamView } from "./components/ChatStreamView.tsx";
import type { ConversationActions } from "./components/ConversationPane.tsx";
import { InboxSection } from "./components/InboxSection.tsx";
import { NotesLibraryView } from "./components/NotesLibraryView.tsx";
import { OfflineSectionPane } from "./components/OfflineSectionPane.tsx";
import { RemindersSection } from "./components/RemindersSection.tsx";
import { ToastHost } from "./components/ui/toast-host.tsx";
import { WorkspaceNotice } from "./components/WorkspaceNotice.tsx";
import { WorkspaceSidebar } from "./components/WorkspaceSidebar.tsx";
import { isDesktopHost } from "./lib/desktopHost.ts";
import { useAirdustWorkspace } from "./lib/useAirdustWorkspace.ts";
import { describeConnectionProblem } from "./lib/workspaceProblem.ts";
import { canOpenActivity, readNoteReminders } from "./lib/workspaceSlices.ts";

type Workspace = ReturnType<typeof useAirdustWorkspace>;

function describeConversationActions(ws: Workspace): ConversationActions {
  return {
    allowSend: ws.snapshot?.allowSend ?? false,
    revision: ws.revision,
    onSendChatMessage: ws.stageChatMessage,
    onToggleReaction: ws.toggleChatReaction,
    onOpenSearch: () => ws.setActiveModal("command-palette"),
    onEnableSend: () => void ws.setSafetyMode({ allowSend: true }),
    onOpenMessage: (channelId, { messageId, threadParentId }) =>
      ws.navigateTo("chats", messageId, channelId, threadParentId ?? undefined),
    onOpenCalendarEvent: (eventId) => ws.navigateTo("calendar", eventId),
  };
}

function ChatsSectionView({ ws }: { readonly ws: Workspace }) {
  const { channelId } = ws.conversation;
  return (
    <ChatStreamView
      channels={ws.channels}
      directMessages={ws.directMessages}
      accounts={ws.accounts}
      openCount={ws.chatOpenCount}
      conversation={ws.conversation}
      conversationActions={describeConversationActions(ws)}
      inboxItem={ws.inboxItems.find(
        (item) => item.kind === "channel" && item.channelId === channelId,
      )}
      triage={{
        onSettle: ws.settleItem,
        onRestoreToInbox: ws.restoreToInbox,
        onOpenSnoozeFor: (id) => {
          ws.setSnoozeTargetId(id);
          ws.setActiveModal("snooze");
        },
        onToggleFlag: ws.toggleFlag,
        onSetUnread: ws.setUnread,
        onArchive: ws.archiveItem,
        onDelete: ws.deleteItem,
      }}
      shortcutsDisabled={ws.activeModal !== null || ws.setupStep !== null}
      onSelectChannel={(id, withUnreadThread) => {
        ws.setActiveChannelId(id);
        const chat = ws.directMessages.find((directMessage) => directMessage.id === id);
        const unreadThreadId = withUnreadThread ? chat?.unreadThreadId : undefined;
        const isOpen = id === ws.conversation.channelId;
        const keepsThread = isOpen && withUnreadThread && !ws.conversation.isThreadPicked;
        if (keepsThread && unreadThreadId === undefined) return;
        ws.setActiveThreadParentId(unreadThreadId ?? null, { isPicked: false });
      }}
      isPicking={ws.activeModal === "new-chat"}
      onChangePicking={(isPicking) => ws.setActiveModal(isPicking ? "new-chat" : null)}
      onRefreshSnapshot={ws.refreshSnapshot}
      onOpenSources={(source) => ws.openSettings(source)}
    />
  );
}

function ActiveWorkspacePane({ ws }: { readonly ws: Workspace }) {
  if (ws.section === "inbox") {
    return <InboxSection ws={ws} conversationActions={describeConversationActions(ws)} />;
  }
  if (ws.section === "chats") return <ChatsSectionView ws={ws} />;
  if (ws.section === "calendar") {
    return (
      <CalendarAgendaView
        nowMs={ws.nowMs}
        useUtc={ws.snapshot?.mode === "local-fixtures"}
        todayDateKey={ws.todayDateKey}
        selectedDateKey={ws.selectedDateKey}
        events={ws.calendarEvents}
        hasFailed={ws.hasCalendarFailed}
        accounts={ws.accounts}
        viewMode={ws.calendarViewMode}
        visibility={ws.calendarVisibility}
        onSelectDate={ws.setSelectedDateKey}
        onChangeViewMode={ws.setCalendarViewMode}
        canWrite={
          ws.snapshot?.allowCalendarChanges === true || ws.snapshot?.mode === "local-fixtures"
        }
        onAllowWriteback={() => ws.setSafetyMode({ allowCalendarChanges: true })}
        contacts={ws.contacts}
        allowSend={ws.snapshot?.allowSend === true}
        revision={ws.revision}
        newEventDraftId={ws.newEventDraftId}
        onOpenNewEvent={ws.openNewEvent}
        onCloseNewEvent={ws.closeNewEvent}
        onOpenEventModal={(eventId) => {
          ws.clearNewEvent();
          ws.setSelectedEventId(eventId);
          ws.setActiveModal("calendar-event");
        }}
        onOpenSearch={() => ws.setActiveModal("command-palette")}
      />
    );
  }
  if (ws.section === "notes") {
    return (
      <NotesLibraryView
        notes={ws.libraryNotes}
        openNoteId={ws.openNoteId}
        revision={ws.revision}
        shortcutsDisabled={ws.activeModal !== null || ws.setupStep !== null}
        onOpenNote={ws.setOpenNoteId}
        onOpenSearch={() => ws.setActiveModal("command-palette")}
        onNewNote={() => void ws.startNote()}
        onJumpTo={ws.navigateTo}
        sharing={{
          allowSend: ws.snapshot?.allowSend === true,
          accounts: ws.accounts,
          channels: ws.channels,
          directMessages: ws.directMessages,
          onSendToChat: ws.stageChatMessage,
          onSendAsMail: ws.mailNote,
          reminders: readNoteReminders(ws),
        }}
      />
    );
  }
  if (ws.section === "reminders") return <RemindersSection ws={ws} />;
  if (ws.section === "outbox" || ws.section === "back-online") {
    return <OfflineSectionPane ws={ws} />;
  }
  return (
    <AgentsView
      agents={ws.agents}
      keyProblem={ws.snapshot?.agentKeyProblem}
      onRetryKey={ws.retryAgentKey}
      onStartOver={ws.startAgentsOver}
      accounts={ws.accounts}
      drafts={ws.drafts}
      selectedAgentId={ws.selectedAgentId}
      shortcutsDisabled={ws.activeModal !== null || ws.setupStep !== null}
      lastConnectedToken={ws.lastConnectedToken}
      onDismissToken={() => ws.setLastConnectedToken(null)}
      onSelectAgent={ws.setSelectedAgentId}
      onChangeAgent={ws.changeAgent}
      onSetRevoked={ws.setAgentRevoked}
      onRemoveAgent={ws.removeAgent}
      onConnectAgent={() => {
        ws.setSetupOrigin("agents");
        ws.setSetupStep("agent");
      }}
      onOpenSearch={() => ws.setActiveModal("command-palette")}
      canOpenActivity={(entry) => canOpenActivity(ws, entry)}
      onNavigate={ws.navigateTo}
    />
  );
}

/** Root UI shell for Airdust powered live by `airdustd` over RPC + SSE push. */
export function App() {
  const ws = useAirdustWorkspace();
  return (
    <div
      data-section={ws.section}
      data-sidebar-collapsed={!ws.sidebarOpen}
      data-desktop-host={isDesktopHost()}
      data-wide-list={ws.section === "inbox" && ws.look.inboxLines === "one"}
      className="airdust-window relative grid h-screen w-screen overflow-clip outline-none"
    >
      <WorkspaceSidebar ws={ws} />
      <div className="contents" inert={ws.lobbyCall !== null}>
        {ws.snapshot === null ? (
          <main className="airdust-sheet-canvas col-span-2" />
        ) : (
          <ActiveWorkspacePane ws={ws} />
        )}
      </div>
      <WorkspaceNotice message={describeConnectionProblem(ws)} />
      <AppOverlays ws={ws} />
      <ToastHost />
    </div>
  );
}
