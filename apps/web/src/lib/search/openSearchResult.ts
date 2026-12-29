import { toast } from "@ui-sdk/react/toast";

import type { SearchResultView } from "@airdust/contracts";

import { isWritableCalendar } from "../calendarEventDraft.ts";
import { EMPTY_EMAIL_DRAFT } from "../composeHelpers.ts";
import { canStartChats } from "../newChatDirectory.ts";
import { newDraftId } from "../savedDrafts.ts";
import type { useAirdustWorkspace } from "../useAirdustWorkspace.ts";
import { chooseFirstSender } from "../useEmailDraft.ts";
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

/** What the search field can start in this workspace. */
export function createSearchActions(
  ws: Workspace,
  shownAccountId: string | undefined,
): SearchCommandActions {
  const hasMail = ws.accounts.some(({ source, enabled }) => source === "mail" && enabled);
  const hasCalendar = ws.accounts.some(isWritableCalendar);
  const mailState = ws.snapshot?.appleMail;
  return {
    startEmail: hasMail
      ? (to) => {
          if (ws.newEventDraftId !== null || ws.activeModal === "calendar-event") {
            toast("Finish or close your new event first");
            return;
          }
          if (to === undefined) ws.openCompose();
          else startEmailTo(ws, to, shownAccountId);
        }
      : undefined,
    startChat: canStartChats(ws) ? (person) => ws.openNewChat(person) : undefined,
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
