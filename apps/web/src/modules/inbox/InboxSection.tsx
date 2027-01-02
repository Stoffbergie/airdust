import type { useAirdustWorkspace } from "../../workspace/useAirdustWorkspace.ts";
import {
  readNoteReminders,
  resolveAccountFilterLabel,
  resolveMailFolderLabel,
} from "../../workspace/workspaceSlices.ts";
import { groupAccounts } from "../accounts/accountGroups.ts";
import { AccessRequestPane } from "../agents/AccessRequestPane.tsx";
import {
  findOpenRequest,
  listWaitingRequests,
  openRequest,
  type RequestGroup,
} from "../agents/accessRequests.ts";
import { RequestRows } from "../agents/RequestRows.tsx";
import { MeetingsNow } from "../calendar/meeting/MeetingsNow.tsx";
import { describeConversationActions } from "../chat/conversation/conversationActions.ts";
import type { ChatFinderSource } from "../chat/finder/useChatFinder.ts";
import { ChatsSection } from "../chat/list/ChatsSection.tsx";
import { MailClosedNote } from "../mail/message/MailClosedNote.tsx";
import { RemindersSection } from "../reminders/RemindersSection.tsx";
import { openChat, previewChat } from "../search/openSearchResult.ts";
import { WaitingDraftsContext } from "../writing/drafts/chatDrafts.ts";
import { useFailedMailRows } from "../writing/newMessage/sentMailRow.ts";
import { InboxWorkspaceView } from "./InboxWorkspaceView.tsx";

type Workspace = ReturnType<typeof useAirdustWorkspace>;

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

/** What the search in the list of all chats looks through. The mail of one account has none. */
function describeChatFinder(ws: Workspace): ChatFinderSource | undefined {
  if (ws.activeMailFolder !== null || ws.accountFilter !== null) return undefined;
  return {
    channels: ws.channels,
    directMessages: ws.directMessages,
    archivedChats: ws.archivedChats,
    clock: { nowMs: ws.nowMs, useUtc: ws.snapshot?.mode === "local-fixtures" },
    openedChatId: ws.section === "chats" ? ws.conversation.channelId : undefined,
    onOpenChat: (chatId, { isForWriting }) => {
      if (isForWriting) openChat(ws, chatId);
      else previewChat(ws, chatId);
    },
    onSearchMessages: (text) => {
      ws.setSearchedText(text);
      ws.setActiveModal("command-palette");
    },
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

function describeOpenedRequest(ws: Workspace, opened: RequestGroup | undefined) {
  if (opened === undefined) return {};
  return {
    openedChat: (
      <AccessRequestPane
        key={opened[0].request.groupId}
        group={opened}
        accounts={ws.accounts}
        onApprove={ws.approveAccessRequests}
        onDecline={ws.declineAccessRequest}
      />
    ),
  };
}

/** Opens something from the list, also in place of a request. */
function selectListed(ws: Workspace, id: string, options: { readonly markRead: boolean }) {
  ws.setOpenRequestId(null);
  ws.selectInboxItem(id, options);
}

/** What is selected in the list while a chat from elsewhere is open: its own row, if it has one. */
function describeOpenedChat(ws: Workspace) {
  if (ws.section !== "chats") return { openedChat: null };
  const row = ws.findChatRow(ws.conversation.channelId);
  return {
    openedChat: <ChatsSection ws={ws} />,
    selectedItem: row ?? null,
    openedMention: {
      at: undefined,
      isReactedTo: false,
      newestAt: 0,
      newestThreadId: null,
      hasNewer: false,
      isNewerElsewhere: false,
    },
    onOpenSnooze: () => openInboxSnooze(ws, row?.id ?? null),
    onSelectItem: (id: string, options: { readonly markRead: boolean }) => {
      ws.setSection("inbox");
      selectListed(ws, id, options);
    },
  };
}

function describeDrafts(ws: Workspace) {
  const opened = ws.section === "inbox" ? ws.selectedInboxItem : undefined;
  return {
    drafts: ws.drafts,
    openedId: opened?.draftId ?? opened?.id,
    isChatRead: ws.conversation.isOpened,
    onUpdateDraft: ws.updateDraft,
    onAskForChanges: ws.askForChanges,
    onDiscardDraft: ws.discardDraft,
    onRestoreDraft: ws.restoreDraft,
    onApproveDraft: ws.approveDraft,
    onNavigateCitation: ws.navigateTo,
  };
}

function renderAboveList(
  ws: Workspace,
  requests: ReadonlyArray<RequestGroup>,
  openedRequest: RequestGroup | undefined,
) {
  if (ws.activeMailFolder !== null || ws.accountFilter !== null) return null;
  return (
    <>
      <RequestRows
        requests={requests}
        groups={groupAccounts(ws.accounts)}
        lines={ws.look.inboxLines}
        openGroupId={openedRequest?.[0].request.groupId}
        onOpen={(requestId) => openRequest(ws, requestId)}
      />
      <MeetingsNow
        meetings={(ws.snapshot?.meetingsNow ?? []).filter(
          ({ call }) => call?.endedAt === undefined,
        )}
        fixedNowMs={ws.snapshot?.mode === "local-fixtures" ? ws.nowMs : undefined}
        onOpenEvent={(eventId) => ws.navigateTo("calendar", eventId)}
      />
    </>
  );
}

/** The Inbox: its list, and beside it the open item. */
export function InboxSection({ ws }: { readonly ws: Workspace }) {
  const zeroFacts = buildZeroFacts(ws);
  useFailedMailRows(ws);
  const requests = listWaitingRequests(ws.snapshot);
  const openedRequest = findOpenRequest(ws.snapshot, ws);
  return (
    <WaitingDraftsContext value={describeDrafts(ws)}>
      <InboxWorkspaceView
        meetingsNow={renderAboveList(ws, requests, openedRequest)}
        mailClosedNote={<MailClosedNote ws={ws} />}
        folderLabel={resolveMailFolderLabel(ws.activeMailFolder, ws.accounts, ws.mailFolders)}
        lines={ws.look.inboxLines}
        calendars={{
          accounts: ws.accounts,
          hiddenAccountIds: ws.calendarVisibility.hiddenAccountIds,
        }}
        items={ws.visibleInboxItems}
        listKey={ws.inboxListKey}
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
        accounts={ws.accounts}
        rsvpHorizon={ws.rsvpHorizon}
        fixedNowMs={ws.snapshot?.mode === "local-fixtures" ? ws.nowMs : undefined}
        drafts={ws.drafts}
        channels={ws.channels}
        directMessages={ws.directMessages}
        conversation={ws.conversation}
        conversationActions={describeConversationActions(ws)}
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
        onSelectItem={(id, options) => selectListed(ws, id, options)}
        onSettle={ws.settleItem}
        onRestoreToInbox={ws.restoreToInbox}
        onArchive={ws.archiveItem}
        onUndo={ws.undoMoves}
        onDelete={ws.deleteItem}
        onDiscardDraft={(id) => void ws.discardDraft(id)}
        onApproveDraft={ws.approveDraft}
        onUpdateDraft={ws.updateDraft}
        onToggleFlag={ws.toggleFlag}
        onSetUnread={ws.setUnread}
        onMoveToFolder={ws.moveToFolder}
        onChangeRsvp={ws.setInviteRsvp}
        askActions={buildAskActions(ws)}
        onSendMailReply={ws.stageMailReply}
        chatFinder={describeChatFinder(ws)}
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
        onSendHeldMail={(outboxId, inboxId) =>
          void ws.sendHeldMail({ outboxId, inboxId, isInView: true })
        }
        onEditHeldMail={(outboxId, inboxId) => void ws.editHeldMail(outboxId, inboxId)}
        onEnableSend={() => void ws.setSafetyMode({ allowSend: true })}
        onOpenChannel={(channelId, threadParentId) =>
          openInboxChannel(ws, channelId, threadParentId)
        }
        onOpenCalendar={(eventId) => ws.navigateTo("calendar", eventId)}
        onAnswerInCalendar={ws.openEventInCalendar}
        onNavigateCitation={ws.navigateTo}
        onOpenNote={(noteId) => {
          ws.setSection("inbox");
          ws.setSelectedInboxId(noteId);
          ws.setInspectedHistoryId(noteId);
        }}
        onMailNote={ws.mailNote}
        noteReminders={readNoteReminders(ws)}
        {...describeOpenedChat(ws)}
        {...describeOpenedRequest(ws, openedRequest)}
      />
    </WaitingDraftsContext>
  );
}
