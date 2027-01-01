// @effect-diagnostics globalTimers:off
import { useEffect, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { GlobalSearchResponse, NoteLinkTarget, SearchHitView } from "@airdust/contracts";
import { CHAT_SOURCES, isChatSource } from "@airdust/shared/accounts/chatSources";

const MAX_FOUND = 8;
const TYPING_PAUSE_MS = 120;
let nextLinkClient = 0;

function toTarget(hit: SearchHitView): NoteLinkTarget | undefined {
  const { source, title, targetId, channelId, threadParentId, subtitle } = hit;
  if (isChatSource(source)) {
    return { source, name: title, hint: hit.snippet, targetId, channelId, threadParentId };
  }
  if (source === "calendar") return { source, name: title, hint: hit.time, targetId };
  const [sender = ""] = subtitle.split(" · ");
  return source === "mail" ? { source, name: title, hint: sender, targetId } : undefined;
}

function listFound(
  { bestMatch, related, channels }: GlobalSearchResponse,
  directChats: ReadonlyArray<NoteLinkTarget>,
): Array<NoteLinkTarget> {
  const hits = bestMatch === undefined ? related : [bestMatch, ...related];
  const channelTargets = channels.map(({ id, source, name, workspaceName }): NoteLinkTarget => ({
    source,
    name,
    hint: workspaceName,
    channelId: id,
  }));
  const seenChats = new Set<string>();
  const chats: Array<NoteLinkTarget> = [];
  for (const chat of [...directChats, ...channelTargets]) {
    const key = chat.channelId ?? "";
    if (seenChats.has(key)) continue;
    seenChats.add(key);
    chats.push(chat);
  }
  return [...chats.slice(0, MAX_FOUND / 2), ...hits.flatMap((hit) => toTarget(hit) ?? [])].slice(
    0,
    MAX_FOUND,
  );
}

const LINK_SOURCES = ["mail", ...CHAT_SOURCES, "calendar"] as const;

async function findTargets(
  words: string,
  clientKey: string,
): Promise<ReadonlyArray<NoteLinkTarget>> {
  if (words === "") return callDaemonRpc<Array<NoteLinkTarget>>("notes.listLinkTargets", {});
  const [search, directChats] = await Promise.all([
    callDaemonRpc<GlobalSearchResponse>("search.query", {
      query: words,
      sources: LINK_SOURCES,
      clientKey,
    }),
    callDaemonRpc<Array<NoteLinkTarget>>("notes.listLinkTargets", { query: words }),
  ]);
  return listFound(search, directChats);
}

/**
 * Finds the mails, chats and events to link to: recent ones, or those that fit what was typed.
 * Reports `isLoading` while debouncing or waiting for the latest query so Enter never picks stale
 * results.
 */
export function useLinkTargets(typed: string): {
  readonly targets: ReadonlyArray<NoteLinkTarget>;
  readonly isLoading: boolean;
  readonly hasFailed: boolean;
} {
  const [clientKey] = useState(() => `notes-link-${String(++nextLinkClient)}`);
  const [result, setResult] = useState<{
    readonly forWords: string | undefined;
    readonly targets: ReadonlyArray<NoteLinkTarget>;
    readonly hasFailed: boolean;
  }>({ forWords: undefined, targets: [], hasFailed: false });
  const words = typed.trim();
  useEffect(() => {
    let isLatest = true;
    const find = () => {
      findTargets(words, clientKey)
        .then(
          (found) => ({ targets: found, hasFailed: false }),
          () => ({ targets: [] as ReadonlyArray<NoteLinkTarget>, hasFailed: true }),
        )
        .then(({ targets, hasFailed }) => {
          if (isLatest) setResult({ forWords: words, targets, hasFailed });
        })
        .catch(() => undefined);
    };
    const timer = setTimeout(find, words === "" ? 0 : TYPING_PAUSE_MS);
    return () => {
      isLatest = false;
      clearTimeout(timer);
    };
  }, [clientKey, words]);
  const isLoading = result.forWords !== words;
  return {
    targets: isLoading ? [] : result.targets,
    isLoading,
    hasFailed: !isLoading && result.hasFailed,
  };
}
