import { useEffect, useMemo, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { ChannelLatestView, ChatPeopleView, ChatSourceId } from "@airdust/contracts";
import { CHAT_SOURCES } from "@airdust/shared/accounts/chatSources";

import type {
  ChatChannel,
  DirectMessageThread,
  InboxItem,
} from "../../../workspace/workspaceTypes.ts";
import type { SearchClock } from "../../search/resultTime.ts";
import { splitTypedWords } from "./chatSearch.ts";
import { findChats, prepareChats, toChatRowId } from "./findChats.ts";

const NO_LATEST: ReadonlyArray<ChannelLatestView> = [];
const NO_PEOPLE: ChatPeopleView = { names: [], chats: {} };
const NO_WORDS: ReadonlyArray<string> = [];

/** What the search in the list looks through, and where it leads. */
export interface ChatFinderSource {
  readonly channels: ReadonlyArray<ChatChannel>;
  readonly directMessages: ReadonlyArray<DirectMessageThread>;
  /** The ones that are out of the list, which only this search still has. */
  readonly archivedChats: ReadonlyArray<InboxItem>;
  readonly clock: SearchClock;
  /** The chat on screen, when it was opened from somewhere else than the list. */
  readonly openedChatId: string | undefined;
  readonly onOpenChat: (chatId: string, options: { readonly isForWriting: boolean }) => void;
  readonly onSearchMessages: (text: string) => void;
}

/** Reads who is in the chats and what the channels had last, once for every time it is opened. */
function useChatFacts(isOpen: boolean) {
  const [facts, setFacts] = useState({ latest: NO_LATEST, people: NO_PEOPLE });
  useEffect(() => {
    if (!isOpen) return;
    let isCurrent = true;
    const note = (patch: Partial<typeof facts>) => {
      if (isCurrent) setFacts((prev) => ({ ...prev, ...patch }));
    };
    void callDaemonRpc<ReadonlyArray<ChannelLatestView>>("search.channelsLatest", {})
      .then((latest) => note({ latest }))
      .catch(() => undefined);
    void callDaemonRpc<ChatPeopleView>("search.chatPeople", {})
      .then((people) => note({ people }))
      .catch(() => undefined);
    return () => {
      isCurrent = false;
    };
  }, [isOpen]);
  return facts;
}

/** The rows that are found, or nothing while the whole list is there. */
function useFoundRows(
  source: ChatFinderSource | undefined,
  items: ReadonlyArray<InboxItem>,
  search: { readonly isOpen: boolean; readonly text: string; readonly app: string | undefined },
): ReadonlyArray<InboxItem> | undefined {
  const { isOpen, text, app } = search;
  const facts = useChatFacts(isOpen);
  const clockKey = source?.clock.nowMs ?? 0;
  const useUtc = source?.clock.useUtc ?? false;
  const { channels, directMessages, archivedChats } = source ?? {};
  const findable = useMemo(() => {
    if (!isOpen || channels === undefined || directMessages === undefined) return undefined;
    const clock = { nowMs: clockKey, useUtc };
    const rows = [...(archivedChats ?? []), ...items];
    return prepareChats({ channels, directMessages, items: rows, ...facts, clock });
  }, [isOpen, channels, directMessages, archivedChats, items, facts, clockKey, useUtc]);
  return useMemo(() => {
    if (findable === undefined) return undefined;
    if (text.trim() !== "") return findChats(findable, { text, app });
    return app === undefined ? undefined : items.filter((item) => item.source === app);
  }, [findable, items, text, app]);
}

/** The search in the list of chats: what was typed, what it found and which row Enter opens. */
export function useChatFinder(
  source: ChatFinderSource | undefined,
  listed: ReadonlyArray<InboxItem>,
) {
  const [isAsked, setIsAsked] = useState(false);
  const [text, setText] = useState("");
  const [chosenApp, setApp] = useState<ChatSourceId>();
  const [pointedAt, setPointedAt] = useState(-1);
  const isOpen = isAsked && source !== undefined;
  const isTyped = text.trim() !== "";
  const lookFor = (next: { readonly text: string; readonly app: ChatSourceId | undefined }) => {
    setText(next.text);
    setApp(next.app);
    setPointedAt(next.text.trim() === "" ? -1 : 0);
  };
  const { channels, directMessages } = source ?? {};
  const apps = useMemo(() => {
    const chats = [...(channels ?? []), ...(directMessages ?? [])];
    const connected = new Set(chats.map((chat) => chat.source));
    return CHAT_SOURCES.filter((chatApp) => connected.has(chatApp));
  }, [channels, directMessages]);
  const app = chosenApp !== undefined && apps.includes(chosenApp) ? chosenApp : undefined;
  const found = useFoundRows(source, listed, { isOpen, text, app });
  if (isAsked && source === undefined) {
    setIsAsked(false);
    lookFor({ text: "", app: undefined });
  }
  return {
    isOpen,
    text,
    app,
    apps,
    found,
    isTyped,
    words: isTyped ? splitTypedWords(text) : NO_WORDS,
    pointedItem: found?.[pointedAt],
    pointAt: setPointedAt,
    movePointer: (step: number) =>
      setPointedAt((prev) => Math.max(0, Math.min((found?.length ?? 0) - 1, prev + step))),
    changeText: (next: string) => lookFor({ text: next, app }),
    chooseApp: (next: ChatSourceId | undefined) => lookFor({ text, app: next }),
    open: () => setIsAsked(true),
    close: () => {
      setIsAsked(false);
      lookFor({ text: "", app: undefined });
    },
    openedRowId: source?.openedChatId === undefined ? undefined : toChatRowId(source.openedChatId),
  };
}

export type ChatFinder = ReturnType<typeof useChatFinder>;
