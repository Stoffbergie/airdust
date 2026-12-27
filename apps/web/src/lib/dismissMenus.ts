import { useEffect, useLayoutEffect, useRef } from "react";

export const DISMISS_MENUS_EVENT = "airdust:dismiss-menus";

/** Closes open portal menus, popovers, and previews when another full-pane view covers them. */
export function dismissOpenMenus(): void {
  window.dispatchEvent(new Event(DISMISS_MENUS_EVENT));
}

/** Runs `onDismiss` whenever `dismissOpenMenus()` fires while `isOpen` is true. */
export function useDismissOnCover(isOpen: boolean, onDismiss: () => void): void {
  const stateRef = useRef({ isOpen, onDismiss });
  useLayoutEffect(() => {
    stateRef.current = { isOpen, onDismiss };
  }, [isOpen, onDismiss]);
  useEffect(() => {
    const handle = () => {
      if (stateRef.current.isOpen) stateRef.current.onDismiss();
    };
    window.addEventListener(DISMISS_MENUS_EVENT, handle);
    return () => window.removeEventListener(DISMISS_MENUS_EVENT, handle);
  }, []);
}

interface PendingNoteCopy {
  readonly fromNoteId: string;
  readonly toNoteId: string;
  readonly pickCount: number;
}

let pendingNoteCopy: PendingNoteCopy | null = null;

/**
 * Tracks when New Message covers Inbox, dismissing open menus/previews and deferring any copied
 * note navigation until New Message closes.
 */
export function useInboxCover(args: {
  readonly isCovered: boolean;
  readonly currentNoteId: string | null;
  readonly pickCount: number;
  readonly onNavigateNote: (noteId: string) => void;
}): (noteId: string) => void {
  const { isCovered, currentNoteId, pickCount, onNavigateNote } = args;
  const isCoveredRef = useRef(isCovered);
  const currentNoteIdRef = useRef(currentNoteId);
  const pickCountRef = useRef(pickCount);
  const onNavigateRef = useRef(onNavigateNote);
  useLayoutEffect(() => {
    currentNoteIdRef.current = currentNoteId;
    pickCountRef.current = pickCount;
    onNavigateRef.current = onNavigateNote;
  }, [currentNoteId, pickCount, onNavigateNote]);
  useLayoutEffect(() => {
    const wasCovered = isCoveredRef.current;
    isCoveredRef.current = isCovered;
    if (!wasCovered && isCovered) dismissOpenMenus();
    if (pendingNoteCopy !== null && pickCount !== pendingNoteCopy.pickCount) {
      pendingNoteCopy = null;
    }
    if (!isCovered && pendingNoteCopy !== null) {
      const pending = pendingNoteCopy;
      pendingNoteCopy = null;
      if (currentNoteId === pending.fromNoteId && pickCount === pending.pickCount) {
        onNavigateRef.current(pending.toNoteId);
      }
    }
  }, [isCovered, currentNoteId, pickCount]);
  return (noteId: string) => {
    if (!isCoveredRef.current) {
      onNavigateRef.current(noteId);
      return;
    }
    if (currentNoteIdRef.current !== null) {
      pendingNoteCopy = {
        fromNoteId: currentNoteIdRef.current,
        toNoteId: noteId,
        pickCount: pickCountRef.current,
      };
    }
  };
}
