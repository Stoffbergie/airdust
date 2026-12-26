import { AgentsView } from "./components/AgentsView.tsx";
import { AppOverlays } from "./components/AppOverlays.tsx";
import { CalendarAgendaView } from "./components/CalendarAgendaView.tsx";
import { ChatStreamView } from "./components/ChatStreamView.tsx";
import type { ConversationActions } from "./components/ConversationPane.tsx";
import { InboxWorkspaceView } from "./components/InboxWorkspaceView.tsx";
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
    onOpenCalendarEvent: (eventId) => ws.navigateTo("calendar", eventId),
  };
}

function resolveFilterLabel(ws: Workspace): string | null {
  const filterAccount =
    ws.accountFilter !== null
      ? ws.accounts.find((a) => a.id === ws.accountFilter || a.address === ws.accountFilter)
      : undefined;
  return filterAccount !== undefined
    ? filterAccount.label || filterAccount.address
    : ws.accountFilter;
}

function buildZeroFacts(ws: Workspace) {
  return {
    appIcon: ws.appIcon,
    hasAccounts: ws.accounts.length > 0,
    readingFirstTime:
      ws.snapshot?.firstSyncPending === true && !ws.accounts.some((a) => a.source === "mail"),
    nextUpcomingEvent: ws.snapshot?.nextUpcomingEvent,
    onOpenSources: () => {
      ws.setSetupOrigin("onboarding");
      ws.setSetupStep("choose");
    },
    onRefreshSnapshot: () => void ws.refreshSnapshot(),
  };
}

function InboxSectionView({ ws }: { readonly ws: Workspace }) {
  const filterLabel = resolveFilterLabel(ws);
  return (
    <InboxWorkspaceView
      folderLabel={ws.activeMailFolder?.label ?? null}
      calendars={{
        accounts: ws.accounts,
        hiddenAccountIds: ws.calendarVisibility.hiddenAccountIds,
      }}
      items={ws.visibleInboxItems}
      selectedItem={ws.selectedInboxItem}
      openedMention={ws.openedMention}
      renderReminder={(opened) => <RemindersSection ws={ws} only={opened} />}
      selectedKnowledgeItem={ws.selectedKnowledgeItem}
      mailFolder={ws.mailFolder}
      mailDetail={ws.mailDetail}
      openedMessageId={ws.inspectedHistoryId}
      pickCount={ws.pickCount}
      onRetryMailDetail={ws.retryMailDetail}
      contacts={ws.contacts}
      rsvpHorizon={ws.rsvpHorizon}
      fixedNowMs={ws.snapshot?.mode === "local-fixtures" ? ws.nowMs : undefined}
      drafts={ws.drafts}
      channels={ws.channels}
      directMessages={ws.directMessages}
      conversation={ws.conversation}
      conversationActions={describeConversationActions(ws)}
      revision={ws.revision}
      isLive={ws.snapshot !== null && ws.snapshot.mode !== "local-fixtures"}
      zeroFacts={buildZeroFacts(ws)}
      allowSend={ws.snapshot?.allowSend ?? false}
      allowCalendarChanges={ws.snapshot?.allowCalendarChanges ?? false}
      isOffline={ws.snapshot?.network?.state === "offline"}
      hasMoreMailAccounts={ws.accounts.filter((a) => a.source === "mail" && a.enabled).length > 1}
      shortcutsDisabled={ws.activeModal !== null || ws.setupStep !== null}
      accountFilter={filterLabel}
      rsvpById={ws.rsvpById}
      onClearFilter={() => {
        ws.setAccountFilter(null);
        ws.setActiveMailFolder(null);
      }}
      onSelectItem={ws.selectInboxItem}
      onSettle={ws.settleItem}
      onRestoreToInbox={ws.restoreToInbox}
      onArchive={ws.archiveItem}
      onDelete={ws.deleteItem}
      onApproveDraft={ws.approveDraft}
      onUpdateDraft={ws.updateDraft}
      onToggleFlag={ws.toggleFlag}
      onSetUnread={ws.setUnread}
      onChangeRsvp={ws.setInviteRsvp}
      askActions={{
        allowSend: ws.snapshot?.allowSend ?? false,
        onAsk: ws.askOrganizer,
        onTakeBackAsk: ws.takeBackAsk,
      }}
      onSendMailReply={ws.stageMailReply}
      onOpenSearch={() => ws.setActiveModal("command-palette")}
      onOpenCompose={() => ws.setActiveModal("compose")}
      onOpenSnooze={() => {
        ws.setSnoozeTargetId(ws.selectedInboxItem?.id ?? null);
        ws.setActiveModal("snooze");
      }}
      onOpenSnoozeFor={(id) => {
        ws.setSnoozeTargetId(id);
        ws.setActiveModal("snooze");
      }}
      onCancelOutbox={(outboxId, inboxId) =>
        void ws.cancelOutboxItem({ outboxId, inboxId, isInView: true })
      }
      onForwardMail={(inboxId, itemId) =>
        void ws.forwardMail({ inboxId, itemId, openedItemId: ws.inspectedHistoryId ?? undefined })
      }
      onSendMailNow={(outboxId, inboxId) => void ws.sendMailNow(outboxId, inboxId)}
      onSendHeldMail={(outboxId, inboxId) =>
        void ws.sendHeldMail({ outboxId, inboxId, isInView: true })
      }
      onEditHeldMail={(outboxId, inboxId) => void ws.editHeldMail(outboxId, inboxId)}
      onEnableSend={() => void ws.setSafetyMode({ allowSend: true })}
      onOpenSources={() => {
        ws.setSetupOrigin("onboarding");
        ws.setSetupStep("choose");
      }}
      onOpenChannel={(channelId, threadParentId) => {
        ws.setActiveChannelId(channelId);
        ws.setActiveThreadParentId(threadParentId ?? null);
        ws.setSection("chats");
      }}
      onOpenCalendar={(eventId) => ws.navigateTo("calendar", eventId)}
      onAnswerInCalendar={ws.openEventInCalendar}
      onNavigateCitation={ws.navigateTo}
      onMailNote={ws.mailNote}
      noteReminders={readNoteReminders(ws)}
    />
  );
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
      onSelectChannel={(id) => {
        ws.setActiveChannelId(id);
        ws.setActiveThreadParentId(null);
      }}
      isPicking={ws.activeModal === "new-chat"}
      onChangePicking={(isPicking) => ws.setActiveModal(isPicking ? "new-chat" : null)}
      onOpenSources={() => {
        ws.setSetupOrigin("settings");
        ws.setSetupStep("teams");
      }}
    />
  );
}

function ActiveWorkspacePane({ ws }: { readonly ws: Workspace }) {
  if (ws.section === "inbox") return <InboxSectionView ws={ws} />;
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
      onChangeAccounts={ws.setAgentAccounts}
      onChangeDrafting={ws.setAgentDrafting}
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
      data-sidebar-collapsed={!ws.sidebarOpen}
      data-desktop-host={isDesktopHost()}
      className="airdust-window relative grid h-screen w-screen overflow-hidden outline-none"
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
