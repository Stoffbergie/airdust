import { listChatRows } from "../lib/chatRows.ts";
import type { useAirdustWorkspace } from "../lib/useAirdustWorkspace.ts";
import { findSourceProblem } from "../lib/workspaceProblem.ts";
import { CollapsedSidebarRail } from "./CollapsedSidebarRail.tsx";
import { SidebarNetworkSign } from "./SidebarNetworkSign.tsx";
import { SidebarRail } from "./SidebarRail.tsx";
import { UnsentMailEntry } from "./UnsentMailEntry.tsx";

type Workspace = ReturnType<typeof useAirdustWorkspace>;

function countPendingInvites({ inboxItems, rsvpById }: Workspace): number {
  return inboxItems.filter(
    (item) => item.kind === "calendar" && (rsvpById[item.id] ?? "pending") === "pending",
  ).length;
}

function countMailByAccount(items: Workspace["inboxItems"]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const item of items) {
    if (item.kind === "mail") counts[item.accountId] = (counts[item.accountId] ?? 0) + 1;
  }
  return counts;
}

function createSidebarHandlers(ws: Workspace) {
  return {
    selectAccount: (accountId: string) => {
      const isShown = ws.section === "inbox" && ws.accountFilter === accountId;
      ws.setSection("inbox");
      ws.setAccountFilter(isShown ? null : accountId);
    },
    selectAccountInbox: (accountId: string) => {
      ws.setSection("inbox");
      ws.setActiveMailFolder(null);
      ws.setAccountFilter(accountId);
    },
    selectMailFolder: (selection: Parameters<typeof ws.setActiveMailFolder>[0]) => {
      ws.setSection("inbox");
      ws.setAccountFilter(selection?.accountId ?? null);
      ws.setActiveMailFolder(selection);
    },
    openMailSettings: () => {
      ws.setSetupOrigin("settings");
      ws.setSetupStep("mail");
    },
    selectSection: (next: Parameters<typeof ws.setSection>[0]) => {
      ws.setSection(next);
      if (next === "inbox") {
        ws.setAccountFilter(null);
        ws.setActiveMailFolder(null);
      }
    },
  };
}

function renderNetworkSign(ws: Workspace) {
  const network = ws.snapshot?.network;
  const hasBackOnline = network?.backSince !== undefined || network?.state === "syncing";
  return (
    <SidebarNetworkSign
      network={network}
      collapsed={!ws.sidebarOpen}
      onTryAgain={ws.checkNetwork}
      onStayOffline={ws.setStayOffline}
      onOpenWhatToKeep={() => ws.setActiveModal("settings")}
      onOpenBackOnline={hasBackOnline ? () => ws.setSection("back-online") : undefined}
    />
  );
}

/** Renders either the expanded `SidebarRail` or the `CollapsedSidebarRail` bound to workspace state. */
export function WorkspaceSidebar({ ws }: { readonly ws: Workspace }) {
  const problem = findSourceProblem(ws);
  const showRemindersSection = ws.reminders.length > 0;
  const mailByAccount = countMailByAccount(ws.inboxItems);
  const handlers = createSidebarHandlers(ws);
  const networkSign = renderNetworkSign(ws);
  if (!ws.sidebarOpen) {
    return (
      <CollapsedSidebarRail
        unsentEntry={<UnsentMailEntry ws={ws} collapsed />}
        problem={problem}
        networkSign={networkSign}
        activeSection={ws.section}
        activeAccountFilter={ws.accountFilter}
        activeMailFolder={ws.activeMailFolder}
        accounts={ws.accounts}
        mailFolders={ws.mailFolders}
        mailByAccount={mailByAccount}
        snoozedCount={ws.snoozedCount}
        settledCount={ws.settledCount}
        showRemindersSection={showRemindersSection}
        onExpand={() => ws.setSidebarOpen(true)}
        onSelectSection={handlers.selectSection}
        onSelectAccount={handlers.selectAccount}
        onSelectAccountInbox={handlers.selectAccountInbox}
        onSelectMailFolder={handlers.selectMailFolder}
        onOpenMailSettings={handlers.openMailSettings}
        onOpenSettings={() => ws.setActiveModal("settings")}
      />
    );
  }
  const unreadChats = listChatRows(ws.channels, ws.directMessages, ws.accounts).reduce(
    (sum, chat) => sum + chat.unread,
    0,
  );
  return (
    <SidebarRail
      unsentEntry={<UnsentMailEntry ws={ws} />}
      problem={problem}
      networkSign={networkSign}
      activeSection={ws.section}
      activeAccountFilter={ws.accountFilter}
      activeMailFolder={ws.activeMailFolder}
      showRemindersSection={showRemindersSection}
      accounts={ws.accounts}
      mailFolders={ws.mailFolders}
      counts={{
        inbox: ws.inboxItems.length,
        chats: unreadChats,
        calendarPending: countPendingInvites(ws),
        notes: ws.libraryNotes.length,
        remindersOpen: ws.reminders.filter((r) => !r.completed).length,
        snoozed: ws.snoozedCount,
        settled: ws.settledCount,
        mailByAccount,
      }}
      onSelectSection={handlers.selectSection}
      onSelectAccount={handlers.selectAccount}
      onSelectAccountInbox={handlers.selectAccountInbox}
      onSelectMailFolder={handlers.selectMailFolder}
      onRenameAccount={(accountId, label) => ws.updateAccount({ accountId, label })}
      onOpenMailSettings={handlers.openMailSettings}
      onOpenSettings={() => ws.setActiveModal("settings")}
      onToggleCollapse={() => ws.setSidebarOpen(false)}
    />
  );
}
