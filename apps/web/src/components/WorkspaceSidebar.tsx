import { listChatRows } from "../lib/chatRows.ts";
import type { useAirdustWorkspace } from "../lib/useAirdustWorkspace.ts";
import { findSourceProblem } from "../lib/workspaceProblem.ts";
import { CollapsedSidebarRail } from "./CollapsedSidebarRail.tsx";
import { SidebarRail } from "./SidebarRail.tsx";
import { UnsentMailEntry } from "./UnsentMailEntry.tsx";

type Workspace = ReturnType<typeof useAirdustWorkspace>;

function countPendingInvites({ inboxItems, rsvpById }: Workspace): number {
  return inboxItems.filter(
    (item) => item.kind === "calendar" && (rsvpById[item.id] ?? "pending") === "pending",
  ).length;
}

/** Renders either the expanded `SidebarRail` or the `CollapsedSidebarRail` bound to workspace state. */
export function WorkspaceSidebar({ ws }: { readonly ws: Workspace }) {
  const problem = findSourceProblem(ws);
  const showNotesSection = ws.sourceConfigs?.notes.placement === "sidebar";
  const showRemindersSection = ws.reminders.length > 0;
  const mailByAccount: Record<string, number> = {};
  for (const item of ws.inboxItems) {
    if (item.kind === "mail") {
      mailByAccount[item.accountId] = (mailByAccount[item.accountId] ?? 0) + 1;
    }
  }
  const selectAccount = (accountId: string) => {
    const isShown = ws.section === "inbox" && ws.accountFilter === accountId;
    ws.setSection("inbox");
    ws.setAccountFilter(isShown ? null : accountId);
  };
  const selectAccountInbox = (accountId: string) => {
    ws.setSection("inbox");
    ws.setActiveMailFolder(null);
    ws.setAccountFilter(accountId);
  };
  const selectMailFolder = (selection: Parameters<typeof ws.setActiveMailFolder>[0]) => {
    ws.setSection("inbox");
    ws.setAccountFilter(selection?.accountId ?? null);
    ws.setActiveMailFolder(selection);
  };
  const openMailSettings = () => {
    ws.setSetupOrigin("settings");
    ws.setSetupStep("mail");
  };
  const selectSection = (next: Parameters<typeof ws.setSection>[0]) => {
    ws.setSection(next);
    if (next === "inbox") {
      ws.setAccountFilter(null);
      ws.setActiveMailFolder(null);
    }
  };
  if (!ws.sidebarOpen) {
    return (
      <CollapsedSidebarRail
        unsentEntry={<UnsentMailEntry ws={ws} collapsed />}
        problem={problem}
        activeSection={ws.section}
        activeAccountFilter={ws.accountFilter}
        activeMailFolder={ws.activeMailFolder}
        accounts={ws.accounts}
        mailFolders={ws.mailFolders}
        mailByAccount={mailByAccount}
        snoozedCount={ws.snoozedCount}
        settledCount={ws.settledCount}
        showNotesSection={showNotesSection}
        showRemindersSection={showRemindersSection}
        onExpand={() => ws.setSidebarOpen(true)}
        onSelectSection={selectSection}
        onSelectAccount={selectAccount}
        onSelectAccountInbox={selectAccountInbox}
        onSelectMailFolder={selectMailFolder}
        onOpenMailSettings={openMailSettings}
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
      activeSection={ws.section}
      activeAccountFilter={ws.accountFilter}
      activeMailFolder={ws.activeMailFolder}
      showNotesSection={showNotesSection}
      showRemindersSection={showRemindersSection}
      accounts={ws.accounts}
      mailFolders={ws.mailFolders}
      counts={{
        inbox: ws.inboxItems.length,
        chats: unreadChats,
        calendarPending: countPendingInvites(ws),
        notes: ws.notes.length,
        remindersOpen: ws.reminders.filter((r) => !r.completed).length,
        snoozed: ws.snoozedCount,
        settled: ws.settledCount,
        mailByAccount,
      }}
      onSelectSection={selectSection}
      onSelectAccount={selectAccount}
      onSelectAccountInbox={selectAccountInbox}
      onSelectMailFolder={selectMailFolder}
      onRenameAccount={(accountId, label) => ws.updateAccount({ accountId, label })}
      onOpenMailSettings={openMailSettings}
      onOpenSettings={() => ws.setActiveModal("settings")}
      onToggleCollapse={() => ws.setSidebarOpen(false)}
    />
  );
}
