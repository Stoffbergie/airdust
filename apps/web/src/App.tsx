import { PanelLeft } from "lucide-react";

import { AgentsView } from "./components/AgentsView.tsx";
import { CalendarAgendaView } from "./components/CalendarAgendaView.tsx";
import { ChatStreamView } from "./components/ChatStreamView.tsx";
import { InboxWorkspaceView } from "./components/InboxWorkspaceView.tsx";
import { OnboardingOverlay } from "./components/OnboardingOverlay.tsx";
import { SidebarRail } from "./components/SidebarRail.tsx";
import { WorkspaceModals } from "./components/WorkspaceModals.tsx";
import { useMockWorkspace } from "./lib/useMockWorkspace.ts";

function ActiveWorkspacePane({ ws }: { readonly ws: ReturnType<typeof useMockWorkspace> }) {
  if (ws.section === "inbox") {
    return (
      <InboxWorkspaceView
        items={ws.inboxItems}
        selectedItem={ws.selectedInboxItem}
        rsvpById={ws.rsvpById}
        onSelectItem={ws.selectInboxItem}
        onSettle={ws.settleItem}
        onToggleFlag={ws.toggleFlag}
        onChangeRsvp={ws.setInviteRsvp}
        onOpenSearch={() => ws.setActiveModal("command-palette")}
        onOpenCompose={() => ws.setActiveModal("compose")}
        onOpenSnooze={() => ws.setActiveModal("snooze")}
        onOpenChannel={(channelId) => {
          ws.setActiveChannelId(channelId);
          ws.setSection("chats");
        }}
        onOpenCalendar={() => ws.setSection("calendar")}
      />
    );
  }
  if (ws.section === "chats") {
    return (
      <ChatStreamView
        activeChannelId={ws.activeChannelId}
        onSelectChannel={ws.setActiveChannelId}
        onOpenSearch={() => ws.setActiveModal("command-palette")}
        onOpenCompose={() => ws.setActiveModal("compose")}
      />
    );
  }
  if (ws.section === "calendar") {
    return (
      <CalendarAgendaView
        rsvpStatus={ws.rsvpById["invite-arch"] ?? "pending"}
        onOpenEventModal={() => ws.setActiveModal("calendar-event")}
        onOpenSearch={() => ws.setActiveModal("command-palette")}
        onOpenInboxItem={(id) => ws.navigateTo("inbox", id)}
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

/** Root UI shell for the Airdust macOS desktop renderer with interactive mock state. */
export function App() {
  const ws = useMockWorkspace();
  const archRsvp = ws.rsvpById["invite-arch"] ?? "pending";
  const sidebarCounts = {
    inbox: ws.inboxItems.length,
    chats: ws.inboxItems.filter((item) => item.kind === "channel").length,
    calendarPending: archRsvp === "pending" ? 1 : 0,
    agentsPending: ws.agents.filter((agent) => agent.statusBadge !== undefined).length,
    workMail: ws.inboxItems.filter((item) => item.account === "dirk@tidewell.co").length,
    personalMail: ws.inboxItems.filter((item) => item.account === "dirk@stoffberg.dev").length,
  };

  return (
    <div
      data-theme={ws.resolvedTheme}
      className="airdust-window relative grid h-screen w-screen overflow-hidden p-2 pl-0"
      style={{
        gridTemplateColumns: ws.sidebarOpen ? "208px 308px 1fr" : "44px 308px 1fr",
        gap: "8px",
      }}
    >
      {ws.sidebarOpen ? (
        <SidebarRail
          activeSection={ws.section}
          counts={sidebarCounts}
          activeChannelId={ws.activeChannelId}
          onSelectSection={ws.setSection}
          onSelectChannel={(channelId) => {
            ws.setActiveChannelId(channelId);
            ws.setSection("chats");
          }}
          onOpenSettings={() => ws.setActiveModal("settings")}
          onToggleCollapse={() => ws.setSidebarOpen(false)}
        />
      ) : (
        <div className="flex flex-col items-center pt-3 pl-2">
          <button
            type="button"
            onClick={() => ws.setSidebarOpen(true)}
            aria-label="Expand sidebar"
            className="airdust-sidebar-item inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-[7px] text-[var(--sidebar-muted)]"
          >
            <PanelLeft size={16} strokeWidth={2} />
          </button>
        </div>
      )}

      <ActiveWorkspacePane ws={ws} />

      <WorkspaceModals
        activeModal={ws.activeModal}
        theme={ws.theme}
        sources={ws.sources}
        rsvpStatus={archRsvp}
        onClose={() => ws.setActiveModal(null)}
        onChangeTheme={ws.setTheme}
        onChangeRsvp={(status) => ws.setInviteRsvp("invite-arch", status)}
        onJumpTo={ws.navigateTo}
        onOpenCompose={() => ws.setActiveModal("compose")}
        onOpenSourceSetup={(src) => {
          ws.setActiveModal(null);
          ws.setSetupOrigin(src === "choose" ? "onboarding" : "settings");
          ws.setSetupStep(src);
        }}
        onSnoozeCurrent={() => {
          if (ws.selectedInboxItem !== null) {
            ws.settleItem(ws.selectedInboxItem.id);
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
    </div>
  );
}
