import { useCallback, useLayoutEffect, useState } from "react";

import { listWaitingRequests } from "../../modules/agents/accessRequests.ts";
import { UnsentMailEntry } from "../../modules/outbox/UnsentMailEntry.tsx";
import { SidebarStatus } from "../../modules/presence/SidebarStatus.tsx";
import type { useAirdustWorkspace } from "../../workspace/useAirdustWorkspace.ts";
import { findSourceProblem } from "../../workspace/workspaceProblem.ts";
import { isInboxListShown } from "../../workspace/workspaceSlices.ts";
import type { MailFolderSelection } from "../../workspace/workspaceTypes.ts";
import { CollapsedSidebarRail } from "./CollapsedSidebarRail.tsx";
import { glideSidebar } from "./sidebarFold.ts";
import { SidebarNetworkSign } from "./SidebarNetworkSign.tsx";
import { SidebarRail } from "./SidebarRail.tsx";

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

function buildSidebarCounts(ws: Workspace, mailByAccount: Record<string, number>) {
  return {
    inbox:
      (ws.snapshot?.openInboxCount ?? ws.inboxItems.length) +
      listWaitingRequests(ws.snapshot).length,
    calendarPending: countPendingInvites(ws),
    notes: ws.libraryNotes.length,
    snoozed: ws.snoozedCount,
    settled: ws.settledCount,
    mailByAccount,
  };
}

function renderNetworkSign(ws: Workspace) {
  const network = ws.snapshot?.network;
  return (
    <SidebarNetworkSign
      network={network}
      collapsed={!ws.sidebarOpen}
      onTryAgain={ws.checkNetwork}
      onStayOffline={ws.setStayOffline}
      onOpenWhatToKeep={() => ws.openSettings("offline")}
      onOpenBackOnline={() => ws.setSection("back-online")}
    />
  );
}

function renderStatus({ snapshot, sidebarOpen }: Workspace) {
  if (snapshot?.ownPresence === undefined) return null;
  return (
    <SidebarStatus
      view={snapshot.ownPresence}
      fixedNowMs={snapshot.mode === "local-fixtures" ? snapshot.nowMs : undefined}
      nextMeetingMs={snapshot.nextUpcomingEvent?.startAt}
      isFolded={!sidebarOpen}
      isOffline={snapshot.network?.state === "offline"}
    />
  );
}

/** The accounts that show their mailboxes, and the one that is getting another name. */
function useAccountRows() {
  const [openAccountIds, setOpenAccountIds] = useState<ReadonlySet<string>>(new Set());
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const toggleAccount = (accountId: string) => {
    setOpenAccountIds((open) => {
      const next = new Set(open);
      if (!next.delete(accountId)) next.add(accountId);
      return next;
    });
  };
  return { openAccountIds, toggleAccount, renamingId, setRenamingId };
}

function useMailActions(ws: Workspace) {
  const { setSection, setAccountFilter, setActiveMailFolder } = ws;
  const selectAccount = (accountId: string) => {
    const isShown = isInboxListShown(ws.section) && ws.accountFilter === accountId;
    setSection("inbox");
    setAccountFilter(isShown ? null : accountId);
  };
  const selectAccountInbox = useCallback(
    (accountId: string) => {
      setSection("inbox");
      setAccountFilter(accountId, { clearSelection: true });
    },
    [setSection, setAccountFilter],
  );
  const selectMailFolder = useCallback(
    (selection: MailFolderSelection) => {
      setSection("inbox");
      setActiveMailFolder(selection);
    },
    [setSection, setActiveMailFolder],
  );
  const openMailSettings = () => ws.openSettings("mail");
  const selectSection = (next: Parameters<typeof ws.setSection>[0]) => {
    setSection(next);
    if (next === "inbox") setAccountFilter(null, { clearSelection: true });
  };
  return { selectAccount, selectAccountInbox, selectMailFolder, openMailSettings, selectSection };
}

/** The row that stands for a section. Reminders has none and opens from the calendar. */
function findSidebarSection(section: Workspace["section"]) {
  if (section === "reminders") return "calendar";
  return isInboxListShown(section) ? "inbox" : section;
}

/** Renders either the expanded `SidebarRail` or the `CollapsedSidebarRail` bound to workspace state. */
export function WorkspaceSidebar({ ws }: { readonly ws: Workspace }) {
  const problem = findSourceProblem(ws);
  const { openAccountIds, toggleAccount, renamingId, setRenamingId } = useAccountRows();
  const actions = useMailActions(ws);
  const mailByAccount = countMailByAccount(ws.inboxItems);
  const activeSection = findSidebarSection(ws.section);
  const networkSign = renderNetworkSign(ws);
  const status = renderStatus(ws);
  useLayoutEffect(glideSidebar, [ws.sidebarOpen]);
  if (!ws.sidebarOpen) {
    return (
      <CollapsedSidebarRail
        unsentEntry={<UnsentMailEntry ws={ws} collapsed />}
        problem={problem}
        networkSign={networkSign}
        status={status}
        activeSection={activeSection}
        activeAccountFilter={ws.accountFilter}
        activeMailFolder={ws.activeMailFolder}
        accounts={ws.accounts}
        mailFolders={ws.mailFolders}
        mailByAccount={mailByAccount}
        snoozedCount={ws.snoozedCount}
        settledCount={ws.settledCount}
        hasAccessRequests={listWaitingRequests(ws.snapshot).length > 0}
        onExpand={() => ws.setSidebarOpen(true)}
        onSelectSection={actions.selectSection}
        onSelectAccount={actions.selectAccount}
        onSelectAccountInbox={actions.selectAccountInbox}
        onSelectMailFolder={actions.selectMailFolder}
        onStartRename={(accountId) => {
          setRenamingId(accountId);
          ws.setSidebarOpen(true);
        }}
        onOpenMailSettings={actions.openMailSettings}
        onOpenSettings={() => ws.setActiveModal("settings")}
      />
    );
  }
  return (
    <SidebarRail
      unsentEntry={<UnsentMailEntry ws={ws} />}
      problem={problem}
      networkSign={networkSign}
      status={status}
      activeSection={activeSection}
      activeAccountFilter={ws.accountFilter}
      activeMailFolder={ws.activeMailFolder}
      accounts={ws.accounts}
      mailFolders={ws.mailFolders}
      counts={buildSidebarCounts(ws, mailByAccount)}
      onSelectSection={actions.selectSection}
      openAccountIds={openAccountIds}
      renamingId={renamingId}
      onSetRenamingId={setRenamingId}
      onToggleAccount={toggleAccount}
      onSelectAccountInbox={actions.selectAccountInbox}
      onSelectMailFolder={actions.selectMailFolder}
      onRenameAccount={(accountId, label) => void ws.updateAccount({ accountId, label })}
      onOpenMailSettings={actions.openMailSettings}
      onOpenSettings={() => ws.setActiveModal("settings")}
      onToggleCollapse={() => ws.setSidebarOpen(false)}
    />
  );
}
