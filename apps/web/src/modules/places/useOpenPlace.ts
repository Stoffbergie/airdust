import { useCallback, useEffect, useRef, useState } from "react";

import { readStoredText, storeText } from "../../ui/behaviour/storedPreference.ts";
import type { FocusedChatMessage, NavSection } from "../../workspace/workspaceTypes.ts";
import { closeCallLobby } from "../calls/lobby/callLobby.ts";

const LAST_CHAT_KEY = "airdust.lastChat";

function useOpenChatThread(countOpening: () => void) {
  const [activeThreadParentId, setRaw] = useState<string | null>(null);
  const parentRef = useRef<string | null>(null);
  const openThread = useCallback(
    (parentId: string | null) => {
      if (parentId !== parentRef.current) countOpening();
      parentRef.current = parentId;
      setRaw(parentId);
    },
    [countOpening],
  );
  const clearActiveThread = useCallback(() => {
    parentRef.current = null;
    setRaw(null);
  }, []);
  return {
    activeThreadParentId,
    openThread,
    clearActiveThread,
  };
}

/** The chat that was open last, remembered between visits. */
function useStoredChatId() {
  const [chatId, setChatId] = useState(() => readStoredText(LAST_CHAT_KEY) ?? "");
  useEffect(() => {
    storeText(LAST_CHAT_KEY, chatId);
  }, [chatId]);
  return [chatId, setChatId] as const;
}

/**
 * The open thread, how often a chat was opened, and whether the last time was to write in it or
 * only to look while the keyboard goes through a list.
 */
function useChatOpenings(countOpening: () => void) {
  const { openThread, ...thread } = useOpenChatThread(countOpening);
  const [chatOpenCount, setChatOpenCount] = useState(0);
  const [isChatForWriting, setChatForWriting] = useState(true);
  const [isChatPreviewed, setChatPreviewed] = useState(false);
  const countChatOpening = useCallback(() => {
    setChatOpenCount((count) => count + 1);
    setChatForWriting(true);
    setChatPreviewed(false);
  }, []);
  const setActiveThreadParentId = useCallback(
    (parentId: string | null) => {
      openThread(parentId);
      setChatForWriting(true);
    },
    [openThread],
  );
  const reopenThread = useCallback(
    (parentId: string | null) => {
      openThread(parentId);
      setChatForWriting(false);
    },
    [openThread],
  );
  return {
    ...thread,
    chatOpenCount,
    isChatForWriting,
    isChatPreviewed,
    setChatPreviewed,
    countChatOpening,
    setActiveThreadParentId,
    reopenThread,
  };
}

/**
 * The open section and chat, with the thread open in it and the message opened from a search
 * result. Leaving the chat closes both. The chat stays open, also after a restart. While there is
 * none, the inbox shows its own item.
 */
export function useOpenPlace(countOpening: () => void) {
  const [section, setSectionRaw] = useState<NavSection>("inbox");
  const sectionRef = useRef<NavSection>("inbox");
  const [focusedChatMessage, setFocusedChatMessage] = useState<FocusedChatMessage | null>(null);
  const { clearActiveThread, countChatOpening, reopenThread, ...chatOpenings } =
    useChatOpenings(countOpening);
  const setSection = useCallback(
    (next: NavSection) => {
      closeCallLobby();
      if (sectionRef.current !== next) countOpening();
      sectionRef.current = next;
      if (next !== "chats") {
        setFocusedChatMessage(null);
        clearActiveThread();
      }
      setSectionRaw(next);
    },
    [countOpening, clearActiveThread],
  );
  const [activeChannelId, setActiveChannelIdRaw] = useStoredChatId();
  const setActiveChannelId = useCallback(
    (id: string) => {
      if (id !== activeChannelId) {
        countOpening();
        setFocusedChatMessage(null);
      }
      countChatOpening();
      setActiveChannelIdRaw(id);
    },
    [activeChannelId, countOpening, countChatOpening, setActiveChannelIdRaw],
  );
  /** Puts the chat back as it was, below a dialog that was opened since and without the cursor. */
  const reopenChat = useCallback(
    (threadParentId: string | null, focusedMessage: FocusedChatMessage | null) => {
      sectionRef.current = "chats";
      setSectionRaw("chats");
      reopenThread(threadParentId);
      setFocusedChatMessage(focusedMessage);
    },
    [reopenThread],
  );
  const clearActiveChannel = useCallback(() => {
    setActiveChannelIdRaw("");
    setFocusedChatMessage(null);
    clearActiveThread();
  }, [clearActiveThread, setActiveChannelIdRaw]);
  return {
    section: section === "chats" && activeChannelId === "" ? "inbox" : section,
    setSection,
    activeChannelId,
    setActiveChannelId,
    clearActiveChannel,
    ...chatOpenings,
    reopenChat,
    focusedChatMessage,
    setFocusedChatMessage,
  };
}
