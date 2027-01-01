import type { SearchResultView } from "@airdust/contracts";

import { tell } from "../../window/headerNotices.ts";
import type { useAirdustWorkspace } from "../../workspace/useAirdustWorkspace.ts";
import { canStartChats } from "../accounts/chatAccounts.ts";
import { isWritableCalendar } from "../calendar/eventForm/calendarEventDraft.ts";
import { EMPTY_EMAIL_DRAFT } from "../writing/drafts/composeHelpers.ts";
import { newDraftId } from "../writing/drafts/savedDrafts.ts";
import { chooseFirstSender } from "../writing/drafts/useEmailDraft.ts";
import { formatRecipient, type SearchCommandActions } from "./searchCommands.ts";

type Workspace = ReturnType<typeof useAirdustWorkspace>;

function startEmailTo(ws: Workspace, to: string, shownAccountId: string | undefined): void {
  const mailAccounts = ws.accounts.filter(({ source, enabled }) => source === "mail" && enabled);
  ws.openCompose({
    ...EMPTY_EMAIL_DRAFT,
    id: newDraftId("email"),
    target: to,
    fromAccountId: chooseFirstSender(mailAccounts, shownAccountId ?? null)?.id,
  });
}

/** Opens a chat beside the inbox, at its newest message. */
export function openChat(ws: Workspace, chatId: string): void {
  ws.setFocusedChatMessage(null);
  ws.setActiveChannelId(chatId);
  ws.setActiveThreadParentId(null);
  ws.setSection("chats");
}

/** Shows a chat while the keyboard goes through a list. It stays unread, and gets no cursor. */
export function previewChat(ws: Workspace, chatId: string): void {
  openChat(ws, chatId);
  ws.reopenChat(null, null);
  ws.setChatPreviewed(true);
}

/** What the search field can start in this workspace. */
export function createSearchActions(
  ws: Workspace,
  shownAccountId: string | undefined,
): SearchCommandActions {
  const hasMail = ws.accounts.some(({ source, enabled }) => source === "mail" && enabled);
  const hasCalendar = ws.accounts.some(isWritableCalendar);
  const hasChats = canStartChats(ws);
  const mailState = ws.snapshot?.appleMail;
  const unlessInEvent = (start: () => void) => {
    const isInEvent = ws.newEventDraftId !== null || ws.activeModal === "calendar-event";
    if (isInEvent) tell("Finish or close your new event first");
    else start();
  };
  return {
    startMessage: hasMail || hasChats ? () => unlessInEvent(() => ws.openCompose()) : undefined,
    startEmail: hasMail
      ? (to) => unlessInEvent(() => startEmailTo(ws, to, shownAccountId))
      : undefined,
    startChat: hasChats
      ? (person) => unlessInEvent(() => ws.openCompose(undefined, { person }))
      : undefined,
    startEvent: hasCalendar
      ? () => {
          ws.setSection("calendar");
          ws.openNewEvent();
        }
      : undefined,
    openChat: (chatId) => openChat(ws, chatId),
    openSection: (section) => ws.navigateTo(section),
    openSettings: () => ws.setActiveModal("settings"),
    showAppleMail: mailState === undefined ? undefined : () => void ws.showAppleMail(true),
    hideAppleMail: mailState === "shown" ? () => void ws.showAppleMail(false) : undefined,
    restartAppleMail: mailState === "hidden" ? () => void ws.restartAppleMail() : undefined,
  };
}

function openPerson(result: SearchResultView, actions: SearchCommandActions): void {
  const { accountId, chatId, personId, email, title } = result;
  if (chatId !== undefined) actions.openChat(chatId);
  else if (personId !== undefined && actions.startChat !== undefined) {
    actions.startChat({ accountId, personId });
  } else if (email !== undefined && actions.startEmail !== undefined) {
    actions.startEmail(formatRecipient(title, email));
  }
}

/** Opens exactly what was found: the message in its conversation, the event, the note. */
export function openSearchResult(
  ws: Workspace,
  result: SearchResultView,
  actions: SearchCommandActions,
): void {
  const { kind, targetId, chatId, threadParentId } = result;
  if (kind === "person") openPerson(result, actions);
  else if (targetId === undefined) {
    if (chatId !== undefined) actions.openChat(chatId);
  } else if (chatId !== undefined) ws.navigateTo("chats", targetId, chatId, threadParentId);
  else if (kind === "event") ws.navigateTo("calendar", targetId);
  else if (kind === "reminder") ws.navigateTo("reminders", targetId);
  else if (kind === "note") {
    if (ws.libraryNotes.some((note) => note.id === targetId)) {
      ws.setSection("notes");
      ws.setOpenNoteId(targetId);
    } else {
      ws.navigateTo("inbox", targetId);
    }
  } else ws.navigateTo("inbox", targetId);
}
