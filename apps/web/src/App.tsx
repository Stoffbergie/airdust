import { AgentsView } from "./components/AgentsView.tsx";
import { AppOverlays } from "./components/AppOverlays.tsx";
import { CalendarAgendaView } from "./components/CalendarAgendaView.tsx";
import { ChatStreamView } from "./components/ChatStreamView.tsx";
import { CollapsedSidebarRail } from "./components/CollapsedSidebarRail.tsx";
import { InboxWorkspaceView } from "./components/InboxWorkspaceView.tsx";
import { NotesLibraryView } from "./components/NotesLibraryView.tsx";
import { RemindersView } from "./components/RemindersView.tsx";
import { SidebarRail } from "./components/SidebarRail.tsx";
import { ToastHost } from "./components/ui/toast-host.tsx";
import { useAirdustWorkspace } from "./lib/useAirdustWorkspace.ts";

type Workspace = ReturnType<typeof useAirdustWorkspace>;

function InboxSectionView({ ws }: { readonly ws: Workspace }) {
  const filterAccount =
    ws.accountFilter !== null
      ? ws.accounts.find((a) => a.id === ws.accountFilter || a.address === ws.accountFilter)
      : undefined;
  const filterLabel =
    filterAccount !== undefined ? filterAccount.label || filterAccount.address : ws.accountFilter;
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
      nextUpcomingEvent={ws.snapshot?.nextUpcomingEvent}
      allowSend={ws.snapshot?.allowSend ?? false}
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
        onOpenCompose={() => ws.setActiveModal("compose")}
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
        onChangeRsvp={ws.setInviteRsvp}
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

function SidebarColumn({ ws }: { readonly ws: Workspace }) {
  const showNotesSection = ws.sourceConfigs?.notes.placement === "sidebar";
  const showRemindersSection = ws.reminders.length > 0;
  if (!ws.sidebarOpen) {
    return (
      <CollapsedSidebarRail
        activeSection={ws.section}
        showNotesSection={showNotesSection}
        showRemindersSection={showRemindersSection}
        onExpand={() => ws.setSidebarOpen(true)}
        onSelectSection={(next) => {
          ws.setSection(next);
          if (next === "inbox") {
            ws.setAccountFilter(null);
            ws.setActiveMailFolder(null);
          }
        }}
        onOpenSettings={() => ws.setActiveModal("settings")}
      />
    );
  }
  const pendingInvites = Object.values(ws.rsvpById).filter((s) => s === "pending").length;
  const unreadChats = ws.channels.reduce((sum, ch) => sum + ch.unread, 0);
  const mailByAccount: Record<string, number> = {};
  for (const item of ws.inboxItems) {
    if (item.kind === "mail") {
      mailByAccount[item.accountId] = (mailByAccount[item.accountId] ?? 0) + 1;
    }
  }
  return (
    <SidebarRail
      activeSection={ws.section}
      activeAccountFilter={ws.accountFilter}
      activeMailFolder={ws.activeMailFolder}
      showNotesSection={showNotesSection}
      showRemindersSection={showRemindersSection}
      accounts={ws.accounts}
      mailFolders={ws.mailFolders}
      channels={ws.channels}
      counts={{
        inbox: ws.inboxItems.length,
        chats: unreadChats,
        calendarPending: pendingInvites,
        notes: ws.notes.length,
        remindersOpen: ws.reminders.filter((r) => !r.completed).length,
        agentsPending: ws.agents.filter((agent) => agent.statusBadge !== undefined).length,
        snoozed: ws.snoozedCount,
        settled: ws.settledCount,
        mailByAccount,
      }}
      activeChannelId={ws.activeChannelId}
      onSelectSection={(next) => {
        ws.setSection(next);
        if (next === "inbox") {
          ws.setAccountFilter(null);
          ws.setActiveMailFolder(null);
        }
      }}
      onSelectAccount={(accountId) => {
        ws.setSection("inbox");
        ws.setAccountFilter((prev) => (prev === accountId ? null : accountId));
      }}
      onSelectMailFolder={(selection) => {
        ws.setSection("inbox");
        ws.setActiveMailFolder(selection);
      }}
      onSelectChannel={(channelId) => {
        ws.setActiveChannelId(channelId);
        ws.setActiveThreadParentId(null);
        ws.setSection("chats");
      }}
      onOpenSettings={() => ws.setActiveModal("settings")}
      onToggleCollapse={() => ws.setSidebarOpen(false)}
    />
  );
}

/** Root UI shell for Airdust powered live by `airdustd` over RPC + SSE push. */
export function App() {
  const ws = useAirdustWorkspace();
  if (ws.daemonError !== null && ws.snapshot === null) {
    return (
      <div
        data-theme={ws.resolvedTheme}
        className="flex h-screen w-screen flex-col items-center justify-center bg-[var(--sheet-canvas)] px-6 text-center text-ink"
      >
        <div className="text-[18px] font-semibold">Waiting for local airdustd service…</div>
        <p className="mt-2 max-w-[44ch] text-[13.5px] text-ink-secondary">{ws.daemonError}</p>
      </div>
    );
  }
  return (
    <div
      data-theme={ws.resolvedTheme}
      data-sidebar-collapsed={!ws.sidebarOpen}
      className="airdust-window relative grid h-screen w-screen overflow-hidden outline-none"
    >
      <SidebarColumn ws={ws} />
      <ActiveWorkspacePane ws={ws} />
      <AppOverlays ws={ws} />
      <ToastHost />
    </div>
  );
}
