import { DAEMON_UNREACHABLE_MESSAGE } from "@airdust/client-runtime/daemonClient";

import { AgentsView } from "./components/AgentsView.tsx";
import { AppOverlays } from "./components/AppOverlays.tsx";
import { CalendarAgendaView } from "./components/CalendarAgendaView.tsx";
import { ChatStreamView } from "./components/ChatStreamView.tsx";
import { InboxWorkspaceView } from "./components/InboxWorkspaceView.tsx";
import { NotesLibraryView } from "./components/NotesLibraryView.tsx";
import { RemindersView } from "./components/RemindersView.tsx";
import { ToastHost } from "./components/ui/toast-host.tsx";
import { UnsentMailModal } from "./components/UnsentMailModal.tsx";
import { WorkspaceNotice, type WorkspaceProblem } from "./components/WorkspaceNotice.tsx";
import { WorkspaceSidebar } from "./components/WorkspaceSidebar.tsx";
import { isDesktopHost } from "./lib/desktopHost.ts";
import { useAirdustWorkspace } from "./lib/useAirdustWorkspace.ts";
import { canOpenActivity } from "./lib/workspaceSlices.ts";
import type { SourceSetupId } from "./lib/workspaceTypes.ts";

type Workspace = ReturnType<typeof useAirdustWorkspace>;

function InboxSectionView({ ws }: { readonly ws: Workspace }) {
  const filterAccount =
    ws.accountFilter !== null
      ? ws.accounts.find((a) => a.id === ws.accountFilter || a.address === ws.accountFilter)
      : undefined;
  const filterLabel =
    filterAccount !== undefined ? filterAccount.label || filterAccount.address : ws.accountFilter;
  const readingFirstTime =
    ws.snapshot?.firstSyncPending === true && !ws.accounts.some((a) => a.source === "mail");
  return (
    <InboxWorkspaceView
      folderLabel={ws.activeMailFolder?.label ?? null}
      items={ws.visibleInboxItems}
      selectedItem={ws.selectedInboxItem}
      openedMention={ws.openedMention}
      selectedKnowledgeItem={ws.selectedKnowledgeItem}
      mailFolder={ws.mailFolder}
      mailDetail={ws.mailDetail}
      openedMessageId={ws.inspectedHistoryId}
      pickCount={ws.pickCount}
      onRetryMailDetail={ws.retryMailDetail}
      rsvpHorizon={ws.rsvpHorizon}
      drafts={ws.drafts}
      channels={ws.channels}
      directMessages={ws.directMessages}
      chatMessages={ws.chatMessages}
      revision={ws.revision}
      totalIndexedItems={ws.snapshot?.totalIndexedItems ?? 0}
      hasAccounts={ws.accounts.length > 0}
      readingFirstTime={readingFirstTime}
      nextUpcomingEvent={ws.snapshot?.nextUpcomingEvent}
      allowSend={ws.snapshot?.allowSend ?? false}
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
      onSendMailReply={ws.stageMailReply}
      onToggleReaction={ws.toggleChatReaction}
      onSendChatMessage={ws.stageChatMessage}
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
      onCancelOutbox={(outboxId, inboxId) => void ws.cancelOutboxItem(outboxId, inboxId)}
      onForwardMail={(inboxId, itemId) =>
        void ws.forwardMail({ inboxId, itemId, openedItemId: ws.inspectedHistoryId ?? undefined })
      }
      onSendHeldMail={(outboxId, inboxId) => void ws.sendHeldMail(outboxId, inboxId)}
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
    />
  );
}

function ChatsSectionView({ ws }: { readonly ws: Workspace }) {
  return (
    <ChatStreamView
      channels={ws.channels}
      directMessages={ws.directMessages}
      accounts={ws.accounts}
      activeChannelId={ws.activeChannelId}
      activeThreadParentId={ws.activeThreadParentId}
      focusedMessage={ws.focusedChatMessage}
      messages={ws.chatMessages}
      threadMessages={ws.threadMessages}
      channelDetails={ws.channelDetails}
      hasOlderMessages={ws.hasOlderMessages}
      onLoadOlderMessages={ws.loadOlderMessages}
      allowSend={ws.snapshot?.allowSend ?? false}
      revision={ws.revision}
      shortcutsDisabled={ws.activeModal !== null || ws.setupStep !== null}
      onSelectChannel={(id) => {
        ws.setActiveChannelId(id);
        ws.setActiveThreadParentId(null);
      }}
      onSelectThreadParent={ws.setActiveThreadParentId}
      onSendChatMessage={ws.stageChatMessage}
      onToggleReaction={ws.toggleChatReaction}
      onOpenSearch={() => ws.setActiveModal("command-palette")}
      onEnableSend={() => void ws.setSafetyMode({ allowSend: true })}
      onOpenSources={() => {
        ws.setSetupOrigin("settings");
        ws.setSetupStep("teams");
      }}
    />
  );
}

function ActiveWorkspacePane({ ws }: { readonly ws: Workspace }) {
  if (ws.section === "inbox") {
    return <InboxSectionView ws={ws} />;
  }
  if (ws.section === "chats") {
    return <ChatsSectionView ws={ws} />;
  }
  if (ws.section === "calendar") {
    return (
      <CalendarAgendaView
        nowMs={ws.nowMs}
        useUtc={ws.snapshot?.mode === "local-fixtures"}
        todayDateKey={ws.todayDateKey}
        selectedDateKey={ws.selectedDateKey}
        events={ws.calendarEvents}
        accounts={ws.accounts}
        viewMode={ws.calendarViewMode}
        visibility={ws.calendarVisibility}
        onSelectDate={ws.setSelectedDateKey}
        onChangeViewMode={ws.setCalendarViewMode}
        canWrite={
          ws.snapshot?.allowCalendarChanges === true || ws.snapshot?.mode === "local-fixtures"
        }
        onAllowWriteback={() => ws.setSafetyMode({ allowCalendarChanges: true })}
        onSaveEvent={ws.saveCalendarEvent}
        onOpenEventModal={(eventId) => {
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
        notes={ws.notes}
        onOpenSearch={() => ws.setActiveModal("command-palette")}
        onOpenCompose={() => ws.setActiveModal("compose")}
      />
    );
  }
  if (ws.section === "reminders") {
    return (
      <RemindersView
        reminders={ws.reminders}
        selectedReminderId={ws.selectedReminderId}
        onSelectReminder={ws.setSelectedReminderId}
        onOpenSearch={() => ws.setActiveModal("command-palette")}
        onOpenCompose={() => ws.setActiveModal("compose")}
      />
    );
  }
  return (
    <AgentsView
      agents={ws.agents}
      keyProblem={ws.snapshot?.agentKeyProblem}
      onRetryKey={ws.retryAgentKey}
      onStartOver={ws.startAgentsOver}
      accounts={ws.accounts}
      selectedAgentId={ws.selectedAgentId}
      lastConnectedToken={ws.lastConnectedToken}
      onDismissToken={() => ws.setLastConnectedToken(null)}
      onSelectAgent={ws.setSelectedAgentId}
      onChangeAccount={ws.setAgentAccount}
      onSetRevoked={ws.setAgentRevoked}
      onRemoveAgent={ws.removeAgent}
      onConnectAgent={() => {
        ws.setSetupOrigin("agents");
        ws.setSetupStep("agent");
      }}
      onOpenSearch={() => ws.setActiveModal("command-palette")}
      canOpenActivity={(entry) => canOpenActivity(ws, entry)}
      onNavigateActivity={ws.navigateTo}
    />
  );
}

function describeConnectionProblem({ snapshot, connectionLost, loadError }: Workspace) {
  if (snapshot === null && loadError !== null && loadError !== DAEMON_UNREACHABLE_MESSAGE) {
    return `Airdust could not load your workspace. ${loadError}`;
  }
  if (snapshot === null && (connectionLost || loadError !== null)) {
    return "Waiting for Airdust’s background service to start.";
  }
  if (connectionLost) {
    return "Airdust’s background service stopped responding. What you see may be out of date.";
  }
  return loadError !== null ? `Airdust could not refresh. ${loadError}` : null;
}

function resolveWorkspaceProblem(ws: Workspace): WorkspaceProblem | null {
  const connectionProblem = describeConnectionProblem(ws);
  if (connectionProblem !== null) return { message: connectionProblem };
  const troubled = ws.sources.filter((entry) => entry.notice !== undefined);
  const lostAccess = troubled.find((entry) => entry.freshness === "permission_required");
  const signedOut = troubled.find((entry) => entry.freshness === "reconnect_required");
  const source = lostAccess ?? signedOut ?? troubled[0];
  if (source?.notice === undefined) return null;
  const openSetup = (step: SourceSetupId) => {
    ws.setSetupOrigin("settings");
    ws.setSetupStep(step);
  };
  if (source.freshness === "permission_required") {
    return {
      message: source.notice,
      fix: { label: "Fix access", onSelect: () => openSetup("permissions") },
    };
  }
  if (source.freshness === "reconnect_required") {
    return {
      message: source.notice,
      fix: { label: "Reconnect", onSelect: () => openSetup(source.id) },
    };
  }
  return { message: source.notice };
}

/** Root UI shell for Airdust powered live by `airdustd` over RPC + SSE push. */
export function App() {
  const ws = useAirdustWorkspace();
  return (
    <div
      data-theme={ws.resolvedTheme}
      data-sidebar-collapsed={!ws.sidebarOpen}
      data-desktop-host={isDesktopHost()}
      className="airdust-window relative grid h-screen w-screen overflow-hidden outline-none"
    >
      <WorkspaceSidebar ws={ws} />
      {ws.snapshot === null ? (
        <main className="airdust-sheet-canvas col-span-2" />
      ) : (
        <ActiveWorkspacePane ws={ws} />
      )}
      <WorkspaceNotice problem={resolveWorkspaceProblem(ws)} />
      <AppOverlays ws={ws} />
      {ws.activeModal === "unsent" && <UnsentMailModal ws={ws} />}
      <ToastHost />
    </div>
  );
}
