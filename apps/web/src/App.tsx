import { PanelLeft } from "lucide-react";

import { AgentsView } from "./components/AgentsView.tsx";
import { CalendarAgendaView } from "./components/CalendarAgendaView.tsx";
import { ChatStreamView } from "./components/ChatStreamView.tsx";
import { InboxWorkspaceView } from "./components/InboxWorkspaceView.tsx";
import { OnboardingOverlay } from "./components/OnboardingOverlay.tsx";
import { SidebarRail } from "./components/SidebarRail.tsx";
import { IconTooltip } from "./components/ui/icon-tooltip.tsx";
import { ToastHost } from "./components/ui/toast-host.tsx";
import { WorkspaceModals } from "./components/WorkspaceModals.tsx";
import { TIDEWELL_CHANNELS } from "./lib/mockChatData.ts";
import { useMockWorkspace } from "./lib/useMockWorkspace.ts";

type Workspace = ReturnType<typeof useMockWorkspace>;

function ActiveWorkspacePane({ ws }: { readonly ws: Workspace }) {
  if (ws.section === "inbox") {
    return (
      <InboxWorkspaceView
        items={ws.visibleInboxItems}
        selectedItem={ws.selectedInboxItem}
        accountFilter={ws.accountFilter}
        rsvpById={ws.rsvpById}
        mailReplies={ws.mailReplies}
        draftEdits={ws.draftEdits}
        chatMessagesByKey={ws.chatMessagesByKey}
        threadReplyCount={ws.threadReplies.length}
        onClearFilter={() => ws.setAccountFilter(null)}
        onSelectItem={ws.selectInboxItem}
        onSettle={ws.settleItem}
        onArchive={ws.archiveItem}
        onDelete={ws.deleteItem}
        onApproveDraft={ws.approveDraftItem}
        onUpdateDraftEdit={ws.updateDraftEdit}
        onToggleFlag={ws.toggleFlag}
        onChangeRsvp={ws.setInviteRsvp}
        onSendMailReply={ws.addMailReply}
        onSendChatMessage={ws.addChatMessage}
        onOpenSearch={() => ws.setActiveModal("command-palette")}
        onOpenCompose={() => ws.setActiveModal("compose")}
        onOpenSnooze={() => ws.setActiveModal("snooze")}
        onOpenChannel={(channelId) => {
          ws.setActiveChannelId(channelId);
          ws.setSection("chats");
        }}
        onOpenCalendar={(day) => {
          if (day !== undefined) {
            ws.setSelectedCalendarDay(day);
          }
          ws.setSection("calendar");
        }}
      />
    );
  }
  if (ws.section === "chats") {
    return (
      <ChatStreamView
        activeChannelId={ws.activeChannelId}
        chatMessagesByKey={ws.chatMessagesByKey}
        threadReplies={ws.threadReplies}
        onSelectChannel={ws.setActiveChannelId}
        onSendChatMessage={ws.addChatMessage}
        onAddThreadReply={ws.addThreadReply}
        onOpenSearch={() => ws.setActiveModal("command-palette")}
        onOpenCompose={() => ws.setActiveModal("compose")}
      />
    );
  }
  if (ws.section === "calendar") {
    return (
      <CalendarAgendaView
        selectedDay={ws.selectedCalendarDay}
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
  if (!ws.sidebarOpen) {
    return (
      <div className="airdust-sidebar flex flex-col items-center pt-3">
        <IconTooltip label="Expand sidebar">
          <button
            type="button"
            onClick={() => ws.setSidebarOpen(true)}
            aria-label="Expand sidebar"
            className="airdust-sidebar-item inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-[7px] text-[var(--sidebar-muted)]"
          >
            <PanelLeft size={15} strokeWidth={1.9} />
          </button>
        </IconTooltip>
      </div>
    );
  }

  const pendingInvites = Object.values(ws.rsvpById).filter((s) => s === "pending").length;
  const unreadChats = TIDEWELL_CHANNELS.reduce((sum, ch) => sum + ch.unread, 0);

  return (
    <SidebarRail
      activeSection={ws.section}
      activeAccountFilter={ws.accountFilter}
      counts={{
        inbox: ws.inboxItems.length,
        chats: unreadChats,
        calendarPending: pendingInvites,
        agentsPending: ws.agents.filter((agent) => agent.statusBadge !== undefined).length,
        workMail: ws.inboxItems.filter((item) => item.account === "dirk@tidewell.co").length,
        personalMail: ws.inboxItems.filter((item) => item.account === "dirk@stoffberg.dev").length,
      }}
      activeChannelId={ws.activeChannelId}
      onSelectSection={(next) => {
        ws.setSection(next);
        if (next === "inbox") {
          ws.setAccountFilter(null);
        }
      }}
      onSelectAccount={(account) => {
        ws.setSection("inbox");
        ws.setAccountFilter((prev) => (prev === account ? null : account));
      }}
      onSelectChannel={(channelId) => {
        ws.setActiveChannelId(channelId);
        ws.setSection("chats");
      }}
      onOpenSettings={() => ws.setActiveModal("settings")}
      onToggleCollapse={() => ws.setSidebarOpen(false)}
    />
  );
}

/** Root UI shell for the Airdust macOS desktop renderer with interactive mock state. */
export function App() {
  const ws = useMockWorkspace();
  const researchAgent = ws.agents.find((agent) => agent.id === "research");

  return (
    <div
      data-theme={ws.resolvedTheme}
      className="airdust-window relative grid h-screen w-screen overflow-hidden"
      style={{ gridTemplateColumns: ws.sidebarOpen ? "212px 312px 1fr" : "44px 312px 1fr" }}
    >
      <SidebarColumn ws={ws} />
      <ActiveWorkspacePane ws={ws} />

      <WorkspaceModals
        activeModal={ws.activeModal}
        theme={ws.theme}
        appIcon={ws.appIcon}
        unloadOnClose={ws.unloadOnClose}
        launchAtLogin={ws.launchAtLogin}
        sources={ws.sources}
        allInboxItems={ws.allInboxItems}
        rsvpById={ws.rsvpById}
        selectedEventId={ws.selectedEventId}
        researchAgent={researchAgent}
        onClose={() => ws.setActiveModal(null)}
        onChangeTheme={ws.setTheme}
        onChangeAppIcon={ws.setAppIcon}
        onChangeUnloadOnClose={ws.setUnloadOnClose}
        onChangeLaunchAtLogin={ws.setLaunchAtLogin}
        onChangeRsvp={ws.setInviteRsvp}
        onJumpTo={ws.navigateTo}
        onOpenChannel={(channelId) => {
          ws.setActiveChannelId(channelId);
          ws.setSection("chats");
        }}
        onOpenCompose={() => ws.setActiveModal("compose")}
        onPostToChannel={(channelId, body, attachments) => {
          ws.addChatMessage(channelId, body, attachments);
          ws.setActiveChannelId(channelId);
          ws.setSection("chats");
        }}
        onSaveAgentDraft={(target, subject, body, attachments) => {
          ws.addAgentDraft(target, subject, body, attachments);
          ws.setAccountFilter(null);
          ws.setSection("inbox");
        }}
        onOpenSourceSetup={(src) => {
          ws.setActiveModal(null);
          ws.setSetupOrigin(src === "choose" ? "onboarding" : "settings");
          ws.setSetupStep(src);
        }}
        onSnoozeCurrent={(detail) => {
          if (ws.selectedInboxItem !== null) {
            ws.snoozeItem(ws.selectedInboxItem.id, detail);
          }
        }}
        onApproveResearch={ws.approveResearchCalendar}
      />

      {ws.setupStep !== null && (
        <OnboardingOverlay
          step={ws.setupStep}
          origin={ws.setupOrigin}
          sourceConfigs={ws.sourceConfigs}
          onChangeStep={ws.setSetupStep}
          onSaveSourceConfig={ws.saveSourceConfig}
          onConnectAgent={(clientLabel, scopes) => {
            ws.connectAgent(clientLabel, scopes);
            ws.setSetupStep(null);
            ws.setSection(ws.setupOrigin === "agents" ? "agents" : "inbox");
          }}
          onReturnToSettings={() => {
            ws.setSetupStep(null);
            ws.setActiveModal("settings");
          }}
          onCloseToAgents={() => {
            ws.setSetupStep(null);
            ws.setSection("agents");
          }}
          onFinishOnboarding={() => {
            ws.setSetupStep(null);
            ws.setSection("inbox");
          }}
        />
      )}

      <ToastHost />
    </div>
  );
}
