import type { useAirdustWorkspace } from "../lib/useAirdustWorkspace.ts";
import {
  readNoteReminders,
  resolveAccountFilterLabel,
  resolveMailFolderLabel,
} from "../lib/workspaceSlices.ts";
import type { ConversationActions } from "./ConversationPane.tsx";
import { InboxWorkspaceView } from "./InboxWorkspaceView.tsx";
import { NewMessagePage } from "./NewMessagePage.tsx";
import { RemindersSection } from "./RemindersSection.tsx";

type Workspace = ReturnType<typeof useAirdustWorkspace>;

function OpenNewMessage({ ws }: { readonly ws: Workspace }) {
  const { newMessage } = ws;
  if (newMessage === undefined) return null;
  return (
    <NewMessagePage
      key={newMessage.sessionId}
      focusCount={newMessage.focusCount}
      daemonMode={ws.snapshot?.mode ?? "local-fixtures"}
      accounts={ws.accounts}
      accountId={newMessage.shownAccountId ?? null}
      openedEmail={newMessage.email}
      allowSend={ws.snapshot?.allowSend ?? false}
      revision={ws.revision}
      contacts={ws.contacts}
      onStageEmail={ws.stageNewMail}
      onEnableSend={
        ws.snapshot?.mode === "local-fixtures"
          ? undefined
          : () => void ws.setSafetyMode({ allowSend: true })
      }
      onOpenMail={(inboxId) => ws.navigateTo("inbox", inboxId)}
      onBindEmail={(email) => ws.bindNewMessageEmail(newMessage.sessionId, email)}
      onStartAnother={ws.openCompose}
      onClose={() => ws.closeNewMessage(newMessage)}
    />
  );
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

function openInboxSnooze(ws: Workspace, id: string | null) {
  ws.setSnoozeTargetId(id);
  ws.setActiveModal("snooze");
}

function openInboxChannel(ws: Workspace, channelId: string, threadParentId?: string) {
  ws.setActiveChannelId(channelId);
  ws.setActiveThreadParentId(threadParentId ?? null);
  ws.setSection("chats");
}

function buildAskActions(ws: Workspace) {
  return {
    allowSend: ws.snapshot?.allowSend ?? false,
    onAsk: ws.askOrganizer,
    onTakeBackAsk: ws.takeBackAsk,
  };
}

/** The Inbox: its list, and beside it the open item or the message being written. */
export function InboxSection({
  ws,
  conversationActions,
}: {
  readonly ws: Workspace;
  readonly conversationActions: ConversationActions;
}) {
  const zeroFacts = buildZeroFacts(ws);
  return (
    <InboxWorkspaceView
      newMessage={ws.isComposing ? <OpenNewMessage ws={ws} /> : undefined}
      folderLabel={resolveMailFolderLabel(ws.activeMailFolder, ws.accounts, ws.mailFolders)}
      lines={ws.look.inboxLines}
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
      conversationActions={conversationActions}
      revision={ws.revision}
      isLive={ws.snapshot !== null && ws.snapshot.mode !== "local-fixtures"}
      zeroFacts={zeroFacts}
      allowSend={ws.snapshot?.allowSend ?? false}
      allowCalendarChanges={ws.snapshot?.allowCalendarChanges ?? false}
      isOffline={ws.snapshot?.network?.state === "offline"}
      hasMoreMailAccounts={ws.accounts.filter((a) => a.source === "mail" && a.enabled).length > 1}
      shortcutsDisabled={ws.isComposing || ws.activeModal !== null || ws.setupStep !== null}
      accountFilter={resolveAccountFilterLabel(ws.accountFilter, ws.accounts)}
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
      onDiscardDraft={ws.discardDraft}
      onApproveDraft={ws.approveDraft}
      onUpdateDraft={ws.updateDraft}
      onToggleFlag={ws.toggleFlag}
      onSetUnread={ws.setUnread}
      onMoveToFolder={ws.moveToFolder}
      onChangeRsvp={ws.setInviteRsvp}
      askActions={buildAskActions(ws)}
      onSendMailReply={ws.stageMailReply}
      onOpenSearch={() => ws.setActiveModal("command-palette")}
      onOpenCompose={() => ws.openCompose()}
      onOpenSnooze={() => openInboxSnooze(ws, ws.selectedInboxItem?.id ?? null)}
      onOpenSnoozeFor={(id) => openInboxSnooze(ws, id)}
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
      onOpenSources={zeroFacts.onOpenSources}
      onOpenChannel={(channelId, threadParentId) => openInboxChannel(ws, channelId, threadParentId)}
      onOpenCalendar={(eventId) => ws.navigateTo("calendar", eventId)}
      onAnswerInCalendar={ws.openEventInCalendar}
      onNavigateCitation={ws.navigateTo}
      onMailNote={ws.mailNote}
      noteReminders={readNoteReminders(ws)}
    />
  );
}
