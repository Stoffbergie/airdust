import { useEffect, useMemo, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { ChannelLatestView } from "@airdust/contracts";

import { splitTypedWords } from "../chat/finder/chatSearch.ts";
import {
  type BrowsedChats,
  buildBrowsedGroups,
  type ChatKind,
  listAccountsWith,
} from "./browseChats.ts";

const NOTHING_READ: ReadonlyMap<string, ChannelLatestView> = new Map();

/** Reads the newest message of every channel while channels are on screen, and shows without it. */
function useChannelsLatest(isShown: boolean, revision: number) {
  const shownRevision = isShown ? revision : undefined;
  const [latest, setLatest] = useState(NOTHING_READ);
  useEffect(() => {
    if (shownRevision === undefined) return;
    let isCurrent = true;
    void callDaemonRpc<ReadonlyArray<ChannelLatestView>>("search.channelsLatest", {})
      .then((read) => {
        if (isCurrent) setLatest(new Map(read.map((one) => [one.chatId, one])));
      })
      .catch(() => undefined);
    return () => {
      isCurrent = false;
    };
  }, [shownRevision]);
  return latest;
}

function describeKeys(hasAccounts: boolean): string {
  const goBack = "Backspace goes back to everything.";
  return hasAccounts ? `Shift Tab goes to the next account. ${goBack}` : goBack;
}

/** Every chat of one kind, once one was opened in the search window, and the account it is kept to. */
export function useBrowsedChats(options: {
  readonly chats: BrowsedChats;
  readonly text: string;
  readonly revision: number;
}) {
  const { text, revision } = options;
  const { channels, directMessages, accounts } = options.chats;
  const [kind, setKind] = useState<ChatKind>();
  const [chosenId, setAccountId] = useState<string>();
  const latest = useChannelsLatest(kind === "channels", revision);
  const chats = useMemo(
    () => ({ channels, directMessages, accounts }),
    [channels, directMessages, accounts],
  );
  const choices = useMemo(
    () => (kind === undefined ? [] : listAccountsWith(chats, kind)),
    [chats, kind],
  );
  const accountId = choices.find(({ id }) => id === chosenId)?.id;
  const groups = useMemo(
    () =>
      kind === undefined ? undefined : buildBrowsedGroups(chats, { kind, accountId, text }, latest),
    [chats, kind, accountId, text, latest],
  );
  const accountIds = [undefined, ...choices.map(({ id }) => String(id))];
  return {
    kind,
    /** Nothing while no kind is open. */
    groups,
    accountId,
    /** The accounts to choose from. */
    choices,
    /** The account after the chosen one, and all of them after the last. */
    nextAccountId: accountIds[(accountIds.indexOf(accountId) + 1) % accountIds.length],
    words: kind === undefined ? [] : splitTypedWords(text),
    hint: kind === undefined ? "" : describeKeys(choices.length > 1),
    open: (next: ChatKind) => {
      setKind(next);
      setAccountId(undefined);
    },
    close: () => setKind(undefined),
    chooseAccount: setAccountId,
  };
}
