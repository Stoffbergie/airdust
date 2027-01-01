import { useEffect, useEffectEvent } from "react";

import type { WorkspaceSnapshot } from "@airdust/contracts";
import {
  INBOX_LINK,
  type ItemPlace,
  readCallLink,
  readItemLink,
} from "@airdust/shared/links/itemLink";

import { followOpenedLinks } from "../../window/desktopHost.ts";
import type { JumpTo, NoteSummaryView } from "../../workspace/workspaceTypes.ts";
import { openRequest } from "../agents/accessRequests.ts";
import { answerCall, findToldCall } from "../calls/incomingCall.ts";
import { readNoteAddress } from "../notes/noteAddress.ts";
import { followOpenedPlaces } from "../places/placeOpener.ts";
import type { EmailDraft } from "../writing/drafts/composeHelpers.ts";
import { newDraftId, type SavedEmail, saveEmail } from "../writing/drafts/savedDrafts.ts";
import {
  findOpenAccount,
  pickMailSenderId,
  type ShownMail,
} from "../writing/drafts/useEmailDraft.ts";
import { readMailtoLink } from "./mailtoLink.ts";

/** The part of Airdust that shows what comes from each app. */
export const ITEM_SECTIONS = {
  mail: "inbox",
  teams: "chats",
  slack: "chats",
  whatsapp: "chats",
  calendar: "calendar",
  reminders: "reminders",
  agents: "agents",
} as const;

function hasChat(
  { channels, directMessages }: Pick<WorkspaceSnapshot, "channels" | "directMessages">,
  chatId: string,
): boolean {
  return [...channels, ...directMessages].some(({ id }) => id === chatId);
}

interface LinkWorkspace extends ShownMail {
  readonly snapshot: WorkspaceSnapshot | null;
  readonly reloadSnapshot: () => Promise<void>;
  readonly libraryNotes: ReadonlyArray<NoteSummaryView>;
  readonly navigateTo: JumpTo;
  readonly setSection: (section: "inbox") => void;
  readonly setAccountFilter: (
    accountId: null,
    options: { readonly clearSelection: boolean },
  ) => void;
  readonly setOpenRequestId: (id: string) => void;
  readonly setActiveModal: (modal: null) => void;
  readonly closeCompose: () => void;
  readonly openCompose: (email: SavedEmail, options: { readonly keepActiveEvent: boolean }) => void;
  readonly setOpenNoteId: (noteId: string) => void;
}

/** Closes what lies over the window and shows a mail, chat, event, reminder or request. */
async function showPlace(ws: LinkWorkspace, place: ItemPlace): Promise<void> {
  const { source, targetId, channelId, threadParentId } = place;
  ws.setActiveModal(null);
  ws.closeCompose();
  const isNewChat =
    channelId !== undefined && ws.snapshot !== null && !hasChat(ws.snapshot, channelId);
  if (isNewChat || source === "agents") await ws.reloadSnapshot();
  if (source === "agents" && targetId !== undefined) {
    openRequest(ws, targetId);
    return;
  }
  ws.navigateTo(ITEM_SECTIONS[source], targetId, channelId, threadParentId);
}

/** Opens what is clicked in a notification or in another app, as soon as there is a workspace. */
export function useOpenedLinks(ws: LinkWorkspace): void {
  const isReady = ws.snapshot !== null;
  const openNote = (noteId: string) => {
    const isListed = ws.libraryNotes.some((note) => note.id === noteId);
    ws.navigateTo(isListed ? "notes" : "inbox", noteId);
    if (isListed) ws.setOpenNoteId(noteId);
  };
  const openCall = async (callId: string) => {
    await ws.reloadSnapshot();
    const call = await findToldCall(callId);
    if (call === null) ws.navigateTo("inbox");
    else answerCall(call);
  };
  const writeEmail = (asked: EmailDraft) => {
    const fromAccountId = pickMailSenderId(ws.snapshot?.accounts ?? [], findOpenAccount(ws));
    const email = { ...asked, id: newDraftId("email"), fromAccountId };
    saveEmail(email);
    ws.openCompose(email, { keepActiveEvent: true });
  };
  const open = useEffectEvent((link: string) => {
    const email = readMailtoLink(link);
    if (email !== undefined) {
      writeEmail(email);
      return;
    }
    const place = readItemLink(link);
    if (place !== undefined) {
      void showPlace(ws, place);
      return;
    }
    const noteId = readNoteAddress(link);
    const callId = readCallLink(link);
    const isKnown = noteId !== undefined || callId !== undefined;
    if (!isKnown && link !== INBOX_LINK) return;
    ws.setActiveModal(null);
    ws.closeCompose();
    if (noteId !== undefined) openNote(noteId);
    else if (callId !== undefined) void openCall(callId);
    else ws.navigateTo("inbox");
  });
  const openHere = useEffectEvent((place: ItemPlace) => void showPlace(ws, place));
  useEffect(() => (isReady ? followOpenedLinks(open) : undefined), [isReady]);
  useEffect(() => followOpenedPlaces((place) => openHere(place)), []);
}
