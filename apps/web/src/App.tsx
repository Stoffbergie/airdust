import { CalendarDays, Inbox, MessageSquare, PanelLeft, Settings, Sparkles } from "lucide-react";

import { AgentsView } from "./components/AgentsView.tsx";
import { AppOverlays } from "./components/AppOverlays.tsx";
import { CalendarAgendaView } from "./components/CalendarAgendaView.tsx";
import { ChatStreamView } from "./components/ChatStreamView.tsx";
import { InboxWorkspaceView } from "./components/InboxWorkspaceView.tsx";
import { SidebarRail } from "./components/SidebarRail.tsx";
import { IconTooltip } from "./components/ui/icon-tooltip.tsx";
import { ToastHost } from "./components/ui/toast-host.tsx";
import { isDesktopHost } from "./lib/desktopHost.ts";
import { useAirdustWorkspace } from "./lib/useAirdustWorkspace.ts";
import type { NavSection } from "./lib/workspaceTypes.ts";

type Workspace = ReturnType<typeof useAirdustWorkspace>;

function InboxSectionView({ ws }: { readonly ws: Workspace }) {
  return (
    <InboxWorkspaceView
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
      accountFilter={ws.accountFilter}
      rsvpById={ws.rsvpById}
      onClearFilter={() => ws.setAccountFilter(null)}
      onSelectItem={ws.selectInboxItem}
      onRequestPeek={(id, rev) => void ws.requestHoverPeek(id, rev)}
      onSettle={ws.settleItem}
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

const COLLAPSED_NAV: ReadonlyArray<{ readonly id: NavSection; readonly label: string }> = [
  { id: "inbox", label: "Inbox" },
  { id: "chats", label: "Chats" },
  { id: "calendar", label: "Calendar" },
  { id: "agents", label: "Agents" },
];

function CollapsedNavIcon({ id }: { readonly id: NavSection }) {
  switch (id) {
    case "inbox":
      return <Inbox size={15.5} strokeWidth={1.9} />;
    case "chats":
      return <MessageSquare size={15.5} strokeWidth={1.9} />;
    case "calendar":
      return <CalendarDays size={15.5} strokeWidth={1.9} />;
    case "agents":
      return <Sparkles size={15.5} strokeWidth={1.9} />;
  }
}

function SidebarColumn({ ws }: { readonly ws: Workspace }) {
  if (!ws.sidebarOpen) {
    const padClass = isDesktopHost() ? "pt-[54px] pb-3" : "py-3";
    return (
      <div
        className={`airdust-sidebar airdust-drag-region flex h-full flex-col items-center justify-between ${padClass}`}
      >
        <div className="airdust-no-drag flex flex-col items-center gap-1.5">
          <IconTooltip label="Expand sidebar">
            <button
              type="button"
              onClick={() => ws.setSidebarOpen(true)}
              aria-label="Expand sidebar"
              className="airdust-sidebar-item inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-[7px] text-[var(--sidebar-muted)] hover:text-ink"
            >
              <PanelLeft size={15} strokeWidth={1.9} />
            </button>
          </IconTooltip>
          <div className="my-1.5 h-px w-5 bg-hairline" aria-hidden="true" />
          <nav className="flex flex-col items-center gap-1" aria-label="Primary">
            {COLLAPSED_NAV.map((item) => (
              <IconTooltip key={item.id} label={item.label}>
                <button
                  type="button"
                  onClick={() => {
                    ws.setSection(item.id);
                    if (item.id === "inbox") ws.setAccountFilter(null);
                  }}
                  aria-label={item.label}
                  className={`airdust-sidebar-item inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-[7px] ${
                    ws.section === item.id
                      ? "airdust-sidebar-active text-[var(--sidebar-ink-active)]"
                      : "text-[var(--sidebar-ink)]"
                  }`}
                >
                  <CollapsedNavIcon id={item.id} />
                </button>
              </IconTooltip>
            ))}
          </nav>
        </div>
        <div className="airdust-no-drag">
          <IconTooltip label="Settings">
            <button
              type="button"
              onClick={() => ws.setActiveModal("settings")}
              aria-label="Settings"
              className="airdust-sidebar-item inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-[7px] text-[var(--sidebar-muted)] hover:text-ink"
            >
              <Settings size={15} strokeWidth={1.85} />
            </button>
          </IconTooltip>
        </div>
      </div>
    );
  }
  const pendingInvites = Object.values(ws.rsvpById).filter((s) => s === "pending").length;
  const unreadChats = ws.channels.reduce((sum, ch) => sum + ch.unread, 0);
  const personalAddrs = new Set(ws.accounts.filter((a) => a.isPersonal).map((a) => a.address));
  const mailItems = ws.inboxItems.filter((item) => item.kind === "mail");
  const personalMailCount = mailItems.filter((item) => personalAddrs.has(item.account)).length;
  return (
    <SidebarRail
      activeSection={ws.section}
      activeAccountFilter={ws.accountFilter}
      accounts={ws.accounts}
      channels={ws.channels}
      counts={{
        inbox: ws.inboxItems.length,
        chats: unreadChats,
        calendarPending: pendingInvites,
        agentsPending: ws.agents.filter((agent) => agent.statusBadge !== undefined).length,
        workMail: mailItems.length - personalMailCount,
        personalMail: personalMailCount,
      }}
      activeChannelId={ws.activeChannelId}
      onSelectSection={(next) => {
        ws.setSection(next);
        if (next === "inbox") ws.setAccountFilter(null);
      }}
      onSelectAccount={(account) => {
        ws.setSection("inbox");
        ws.setAccountFilter((prev) => (prev === account ? null : account));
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
      className="airdust-window relative grid h-screen w-screen overflow-hidden"
    >
      <SidebarColumn ws={ws} />
      <ActiveWorkspacePane ws={ws} />
      <AppOverlays ws={ws} />
      <ToastHost />
    </div>
  );
}
