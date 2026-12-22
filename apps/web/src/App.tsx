import { AgentsView } from "./components/AgentsView.tsx";
import { AppOverlays } from "./components/AppOverlays.tsx";
import { CalendarAgendaView } from "./components/CalendarAgendaView.tsx";
import { ChatStreamView } from "./components/ChatStreamView.tsx";
import { InboxWorkspaceView } from "./components/InboxWorkspaceView.tsx";
import { NotesLibraryView } from "./components/NotesLibraryView.tsx";
import { RemindersView } from "./components/RemindersView.tsx";
import { ToastHost } from "./components/ui/toast-host.tsx";
import { WorkspaceNotice, type WorkspaceProblem } from "./components/WorkspaceNotice.tsx";
import { WorkspaceSidebar } from "./components/WorkspaceSidebar.tsx";
import { isDesktopHost } from "./lib/desktopHost.ts";
import { useAirdustWorkspace } from "./lib/useAirdustWorkspace.ts";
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
  const isSettledOrSnoozed =
    ws.activeMailFolder?.role === "settled" || ws.activeMailFolder?.role === "snoozed";
  return (
    <InboxWorkspaceView
      feedTitle={ws.activeMailFolder?.label ?? "Inbox"}
      isSettledOrSnoozed={isSettledOrSnoozed}
      items={ws.visibleInboxItems}
      selectedItem={ws.selectedInboxItem}
      selectedKnowledgeItem={ws.selectedKnowledgeItem}
      mailDetail={ws.mailDetail}
      rsvpHorizon={ws.rsvpHorizon}
      drafts={ws.drafts}
      chatMessages={ws.chatMessages}
      peekCache={ws.peekCache}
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
      onRequestPeek={(id, rev) => void ws.requestHoverPeek(id, rev)}
      onSettle={ws.settleItem}
      onRestoreToInbox={ws.restoreToInbox}
      onArchive={ws.archiveItem}
      onDelete={ws.deleteItem}
      onApproveDraft={ws.approveDraft}
      onUpdateDraft={ws.updateDraft}
      onToggleFlag={ws.toggleFlag}
      onChangeRsvp={ws.setInviteRsvp}
      onSendMailReply={ws.stageMailReply}
      onSendChatMessage={(ch, body) => ws.stageChatMessage(ch, body)}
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
      onEnableSend={() => void ws.setSafetyMode({ allowSend: true })}
      onOpenSources={() => {
        ws.setSetupOrigin("onboarding");
        ws.setSetupStep("choose");
      }}
      onOpenChannel={(channelId) => {
        ws.setActiveChannelId(channelId);
        ws.setActiveThreadParentId(null);
        ws.setSection("chats");
      }}
      onOpenCalendar={(day) => {
        if (day !== undefined) ws.setSelectedCalendarDay(day);
        ws.setSection("calendar");
      }}
      onNavigateCitation={ws.navigateTo}
    />
  );
}

function ActiveWorkspacePane({ ws }: { readonly ws: Workspace }) {
  const allowSend = ws.snapshot?.allowSend ?? false;
  if (ws.section === "inbox") {
    return <InboxSectionView ws={ws} />;
  }
  if (ws.section === "chats") {
    return (
      <ChatStreamView
        channels={ws.channels}
        directMessages={ws.directMessages}
        activeChannelId={ws.activeChannelId}
        activeThreadParentId={ws.activeThreadParentId}
        messages={ws.chatMessages}
        threadReplies={ws.threadReplies}
        channelDetails={ws.channelDetails}
        allowSend={allowSend}
        onSelectChannel={(id) => {
          ws.setActiveChannelId(id);
          ws.setActiveThreadParentId(null);
        }}
        onSelectThreadParent={ws.setActiveThreadParentId}
        onSendChatMessage={(ch, body) => ws.stageChatMessage(ch, body)}
        onAddThreadReply={(ch, parentId, body) =>
          ws.stageChatMessage(ch, body, undefined, parentId)
        }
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
  if (ws.section === "calendar") {
    return (
      <CalendarAgendaView
        nowMs={ws.nowMs}
        useUtc={ws.snapshot?.mode === "local-fixtures"}
        todayDayOfMonth={ws.todayDayOfMonth}
        selectedDay={ws.selectedCalendarDay}
        events={ws.calendarEvents}
        accounts={ws.accounts}
        onSelectDay={ws.setSelectedCalendarDay}
        rsvpById={ws.rsvpById}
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
        onOpenSearch={() => ws.setActiveModal("command-palette")}
        onOpenCompose={() => ws.setActiveModal("compose")}
      />
    );
  }
  return (
    <AgentsView
      agents={ws.agents}
      selectedAgentId={ws.selectedAgentId}
      lastConnectedToken={ws.lastConnectedToken}
      onDismissToken={() => ws.setLastConnectedToken(null)}
      onSelectAgent={ws.setSelectedAgentId}
      onToggleScope={ws.toggleAgentScope}
      onSetRevoked={ws.setAgentRevoked}
      onOpenApproveModal={() => ws.setActiveModal("approve-agent")}
      onConnectAgent={() => {
        ws.setSetupOrigin("agents");
        ws.setSetupStep("agent");
      }}
      onOpenSearch={() => ws.setActiveModal("command-palette")}
      onNavigateActivity={ws.navigateTo}
    />
  );
}

function describeConnectionProblem(ws: Workspace): string | null {
  if (ws.connectionLost) {
    return ws.snapshot === null
      ? "Waiting for Airdust’s background service to start."
      : "Airdust’s background service stopped responding. What you see may be out of date.";
  }
  return ws.loadError !== null ? `Airdust could not refresh. ${ws.loadError}` : null;
}

function resolveWorkspaceProblem(ws: Workspace): WorkspaceProblem | null {
  const connectionProblem = describeConnectionProblem(ws);
  if (connectionProblem !== null) return { message: connectionProblem };
  const source = ws.sources.find((entry) => entry.notice !== undefined);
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
      <ToastHost />
    </div>
  );
}
