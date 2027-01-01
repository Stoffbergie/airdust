import { useCallback, useEffect, useMemo, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { SharedFilesView, SharedLinkView } from "@airdust/contracts";

import type { ChatEntry } from "../../../workspace/workspaceTypes.ts";

/** What was sent in a conversation, the latest first. */
export interface SharedInChat {
  readonly links: ReadonlyArray<SharedLinkView>;
  /** Absent until they are read. */
  readonly files: SharedFilesView | undefined;
  /** Reads the files again, once the place of an old one is known. */
  readonly onPlaceFound: () => void;
}

const NO_LINKS: ReadonlyArray<SharedLinkView> = [];

interface Read<List> {
  readonly channelId: string;
  readonly cause: unknown;
  readonly list: List;
}

const readLinks = (channelId: string) =>
  callDaemonRpc<ReadonlyArray<SharedLinkView>>("chat.getLinks", { channelId });
const readFiles = (channelId: string) =>
  callDaemonRpc<SharedFilesView>("chat.getFiles", { channelId });

/** Reads a list of a conversation, again at every other `cause`. */
function useSentList<List>(
  readList: (channelId: string) => Promise<List>,
  channelId: string,
  cause: unknown,
): List | undefined {
  const [read, setRead] = useState<Read<List>>();
  useEffect(() => {
    let isCurrent = true;
    void readList(channelId)
      .then((next) => {
        if (isCurrent) setRead({ channelId, cause, list: next });
      })
      .catch(() => undefined);
    return () => {
      isCurrent = false;
    };
  }, [readList, channelId, cause]);
  return read?.channelId === channelId ? read.list : undefined;
}

/**
 * Everything that was sent in a conversation besides words. It is read again when the messages
 * change, and the files also when the place of an old one is found.
 */
export function useSharedInChat(
  channelId: string,
  messages: ReadonlyArray<ChatEntry>,
): SharedInChat {
  const [foundCount, setFoundCount] = useState(0);
  const onPlaceFound = useCallback(() => setFoundCount((count) => count + 1), []);
  const filesCause = useMemo(() => ({ messages, foundCount }), [messages, foundCount]);
  const links = useSentList(readLinks, channelId, messages);
  const files = useSentList(readFiles, channelId, filesCause);
  return { links: links ?? NO_LINKS, files, onPlaceFound };
}

/** The part of it that one person sent. */
export function pickSentBy(shared: SharedInChat, personId: string): SharedInChat {
  const { links, files } = shared;
  const isTheirs = ({ authorId }: { readonly authorId?: string | undefined }) =>
    authorId === personId;
  return {
    ...shared,
    links: links.filter(isTheirs),
    files: files && {
      photos: files.photos.filter(isTheirs),
      files: files.files.filter(isTheirs),
    },
  };
}
