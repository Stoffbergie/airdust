import { useCallback, useState } from "react";

import { closeCallLobby, isCallLobbyOpen } from "./callLobby.ts";
import type { SavedEmail } from "./savedDrafts.ts";
import type { ActiveModal, NavSection } from "./workspaceTypes.ts";

interface NewMessage {
  /** The email it was asked to show, instead of the one edited last. */
  readonly email?: SavedEmail | undefined;
}

interface OpenOverMail {
  readonly activeModal: ActiveModal;
  /** The page a new message is written on, which stands in the place of the open mail. */
  readonly newMessage?: NewMessage | undefined;
}

/** Opens something over what is shown: a dialog, or the page a new message is written on. */
export function useOpenOverMail(setSection: (section: NavSection) => void) {
  const [{ activeModal, newMessage }, setOpen] = useState<OpenOverMail>({ activeModal: null });
  const setActiveModal = useCallback(
    (next: ActiveModal | ((current: ActiveModal) => ActiveModal)) =>
      setOpen((open) => {
        const resolved = typeof next === "function" ? next(open.activeModal) : next;
        if (resolved === open.activeModal) return open;
        if (resolved !== null) closeCallLobby();
        return { ...open, activeModal: resolved };
      }),
    [],
  );
  const openCompose = useCallback(
    (email?: SavedEmail) => {
      closeCallLobby();
      setSection("inbox");
      setOpen((open) => ({
        activeModal: null,
        newMessage: email === undefined ? (open.newMessage ?? {}) : { email },
      }));
    },
    [setSection],
  );
  const openComposeUnlessBusy = useCallback(
    (email: SavedEmail) =>
      setOpen((open) => {
        const isBusy =
          open.activeModal !== null || open.newMessage !== undefined || isCallLobbyOpen();
        return isBusy ? open : { activeModal: null, newMessage: { email } };
      }),
    [],
  );
  const closeCompose = useCallback(
    () => setOpen((open) => ({ ...open, newMessage: undefined })),
    [],
  );
  const closeNewMessage = useCallback(
    (closed: NewMessage) =>
      setOpen((open) => (open.newMessage === closed ? { ...open, newMessage: undefined } : open)),
    [],
  );
  return {
    activeModal,
    setActiveModal,
    isComposing: newMessage !== undefined,
    newMessage,
    openCompose,
    openComposeUnlessBusy,
    /** Closes whichever new message is open. */
    closeCompose,
    /** Closes this one, and leaves another that was opened since. */
    closeNewMessage,
  };
}
