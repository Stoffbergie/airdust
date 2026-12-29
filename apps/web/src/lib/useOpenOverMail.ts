import { toast } from "@ui-sdk/react/toast";
import {
  type Dispatch,
  type SetStateAction,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";

import { closeCallLobby, isCallLobbyOpen } from "./callLobby.ts";
import { dismissOpenMenus } from "./dismissMenus.ts";
import { markComposeEmailOpen } from "./draftActivity.ts";
import { isEmptyEmail, newDraftId, type SavedEmail } from "./savedDrafts.ts";
import { isInboxListShown } from "./workspaceSlices.ts";
import type { ActiveModal, NavSection, NewChatPersonRef, SettingsPage } from "./workspaceTypes.ts";

interface NewMessage {
  /** Keeps one compose session mounted even after its draft id is recorded. */
  readonly sessionId: string;
  /** The email it was asked to show, instead of the one edited last. */
  readonly email?: SavedEmail | undefined;
  /** The mailbox shown in Inbox when compose opened, or null when opened from elsewhere. */
  readonly shownAccountId?: string | null | undefined;
}

interface OpenOverMail {
  readonly activeModal: ActiveModal;
  /** The new message being written, in a window over the app. */
  readonly newMessage?: NewMessage | undefined;
  /** The page Settings opens on. */
  readonly settingsPage?: SettingsPage | undefined;
  /** Who New chat starts with, or nobody. */
  readonly newChatPerson?: NewChatPersonRef | undefined;
}

interface OpenOverMailContext {
  readonly section: NavSection;
  readonly shownInboxAccountId: string | null;
  readonly hasNewEventDraft: boolean;
  readonly leaveNewEvent: () => void;
  readonly countOpening: () => void;
}

function nextModalState(
  open: OpenOverMail,
  next: ActiveModal | ((current: ActiveModal) => ActiveModal),
): OpenOverMail {
  const resolved = typeof next === "function" ? next(open.activeModal) : next;
  if (resolved === open.activeModal) return open;
  if (resolved !== null) closeCallLobby();
  return { ...open, activeModal: resolved, settingsPage: undefined, newChatPerson: undefined };
}

function nextUnlessBusyState(
  open: OpenOverMail,
  email: SavedEmail,
  shownAccountId: string | null,
): OpenOverMail {
  const isBusy = open.activeModal !== null || open.newMessage !== undefined || isCallLobbyOpen();
  return isBusy
    ? open
    : { activeModal: null, newMessage: { sessionId: email.id, email, shownAccountId } };
}

function nextOpenComposeState(
  open: OpenOverMail,
  email: SavedEmail | undefined,
  shownAccountId: string | null,
): OpenOverMail {
  if (email !== undefined) {
    return { activeModal: null, newMessage: { sessionId: email.id, email, shownAccountId } };
  }
  return {
    activeModal: null,
    newMessage: open.newMessage ?? { sessionId: newDraftId("compose"), shownAccountId },
  };
}

function nextBindEmailState(
  open: OpenOverMail,
  sessionId: string,
  email: SavedEmail,
): OpenOverMail {
  const current = open.newMessage?.email;
  if (
    open.newMessage?.sessionId !== sessionId ||
    (current?.id === email.id &&
      current.fromAccountId === email.fromAccountId &&
      current.withSignature === email.withSignature)
  ) {
    return open;
  }
  return { ...open, newMessage: { ...open.newMessage, email } };
}

function nextCloseNewMessageState(open: OpenOverMail, closed: NewMessage): OpenOverMail {
  return open.newMessage?.sessionId === closed.sessionId
    ? { ...open, newMessage: undefined }
    : open;
}

function setModalWithContext(
  state: {
    readonly context: OpenOverMailContext;
    readonly current: OpenOverMail;
    readonly setOpen: (updater: (open: OpenOverMail) => OpenOverMail) => void;
  },
  next: ActiveModal | ((current: ActiveModal) => ActiveModal),
): void {
  const { context, current, setOpen } = state;
  const resolved = typeof next === "function" ? next(current.activeModal) : next;
  if (resolved === "calendar-event" && current.activeModal !== "calendar-event") {
    context.countOpening();
  }
  setOpen((open) => nextModalState(open, resolved));
}

function openComposeWithContext(
  state: {
    readonly context: OpenOverMailContext;
    readonly current: OpenOverMail;
    readonly setOpen: (updater: (open: OpenOverMail) => OpenOverMail) => void;
  },
  email?: SavedEmail,
  options?: { readonly keepActiveEvent?: boolean },
): void {
  const { context, current, setOpen } = state;
  const hasActiveEvent = context.hasNewEventDraft || current.activeModal === "calendar-event";
  if (options?.keepActiveEvent === true && hasActiveEvent) {
    const isBlank = email === undefined || isEmptyEmail(email);
    toast(isBlank ? "Finish or close your new event first" : "Draft kept in Unsent");
    return;
  }
  const shownAccountId = isInboxListShown(context.section) ? context.shownInboxAccountId : null;
  dismissOpenMenus();
  closeCallLobby();
  context.leaveNewEvent();
  setOpen((open) => nextOpenComposeState(open, email, shownAccountId));
}

function openComposeUnlessBusyWithContext(
  context: OpenOverMailContext,
  current: OpenOverMail,
  setOpen: (updater: (open: OpenOverMail) => OpenOverMail) => void,
  email: SavedEmail,
): void {
  if (context.section !== "inbox") {
    toast("Forward saved in Unsent");
    return;
  }
  if (current.activeModal !== null || current.newMessage !== undefined || isCallLobbyOpen()) return;
  context.countOpening();
  setOpen((open) => nextUnlessBusyState(open, email, context.shownInboxAccountId));
}

/** Tracks an active new calendar event draft so background mail actions can avoid discarding it. */
export function useNewEventDraft() {
  const nextIdRef = useRef(0);
  const activeIdRef = useRef<number | null>(null);
  const [newEventDraftId, setNewEventDraftId] = useState<number | null>(null);
  const openNewEvent = useCallback(() => {
    closeCallLobby();
    nextIdRef.current += 1;
    activeIdRef.current = nextIdRef.current;
    setNewEventDraftId(nextIdRef.current);
  }, []);
  const closeNewEvent = useCallback((draftId: number): boolean => {
    if (activeIdRef.current !== draftId) return false;
    activeIdRef.current = null;
    setNewEventDraftId(null);
    return true;
  }, []);
  const clearNewEvent = useCallback(() => {
    activeIdRef.current = null;
    setNewEventDraftId(null);
  }, []);
  return { newEventDraftId, openNewEvent, closeNewEvent, clearNewEvent };
}

/** Opens dialogs that are told what to start with. */
function useOpenWith(setOpen: Dispatch<SetStateAction<OpenOverMail>>, countOpening: () => void) {
  const openSettings = useCallback(
    (page: SettingsPage) => {
      closeCallLobby();
      setOpen((current) => ({ ...current, activeModal: "settings", settingsPage: page }));
    },
    [setOpen],
  );
  const openNewChat = useCallback(
    (person?: NewChatPersonRef) => {
      closeCallLobby();
      countOpening();
      setOpen((current) => ({ ...current, activeModal: "new-chat", newChatPerson: person }));
    },
    [setOpen, countOpening],
  );
  return { openSettings, openNewChat };
}

/** Opens something over what is shown: a dialog, or the window a new message is written in. */
export function useOpenOverMail(context: OpenOverMailContext) {
  const [open, setOpen] = useState<OpenOverMail>({ activeModal: null });
  const { activeModal, newMessage, settingsPage = "general", newChatPerson } = open;
  const openEmailId = newMessage?.email?.id;
  useEffect(() => markComposeEmailOpen(openEmailId), [openEmailId]);
  const refs = useRef({ context, current: open });
  useEffect(() => {
    refs.current = { context, current: open };
  }, [context, open]);
  const setActiveModal = useCallback(
    (next: ActiveModal | ((current: ActiveModal) => ActiveModal)) =>
      setModalWithContext({ ...refs.current, setOpen }, next),
    [],
  );
  const { openSettings, openNewChat } = useOpenWith(setOpen, context.countOpening);
  const openCompose = useCallback(
    (email?: SavedEmail, options?: { readonly keepActiveEvent?: boolean }) =>
      openComposeWithContext({ ...refs.current, setOpen }, email, options),
    [],
  );
  const openComposeUnlessBusy = useCallback(
    (email: SavedEmail) =>
      openComposeUnlessBusyWithContext(refs.current.context, refs.current.current, setOpen, email),
    [],
  );
  const bindNewMessageEmail = useCallback(
    (sessionId: string, email: SavedEmail) =>
      setOpen((open) => nextBindEmailState(open, sessionId, email)),
    [],
  );
  const closeCompose = useCallback(
    () => setOpen((open) => ({ ...open, newMessage: undefined })),
    [],
  );
  const closeNewMessage = useCallback(
    (closed: NewMessage) => setOpen((open) => nextCloseNewMessageState(open, closed)),
    [],
  );
  return {
    activeModal,
    setActiveModal,
    settingsPage,
    openSettings,
    newChatPerson,
    openNewChat,
    isComposing: newMessage !== undefined,
    newMessage,
    openCompose,
    openComposeUnlessBusy,
    bindNewMessageEmail,
    /** Closes whichever new message is open. */
    closeCompose,
    /** Closes this one, and leaves another that was opened since. */
    closeNewMessage,
  };
}
