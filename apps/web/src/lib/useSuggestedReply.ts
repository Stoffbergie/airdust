import { useEffect, useState, useSyncExternalStore } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { SuggestedReplyView } from "@airdust/contracts";

import { useSavedReply } from "./savedDrafts.ts";
import { useWindowFocus } from "./useWindowFocus.ts";
import type { ChatEntry } from "./workspaceTypes.ts";

/** Long enough to step through chats without asking for each of them. */
const ASK_DELAY_MS = 400;

/** A reply that waits in the box until it is taken or put away. */
export interface SuggestedReply {
  readonly text: string;
  readonly onPutAway: () => void;
}

const putAwayIds = new Set<string>();
const writerListeners = new Set<() => void>();
const writer = { changes: 0 };

/** Lets the chat that is open ask again, as somebody else writes the replies now, or nobody. */
export function noteWriterChange(): void {
  writer.changes += 1;
  for (const tell of writerListeners) tell();
}

function subscribeToWriter(onChange: () => void): () => void {
  writerListeners.add(onChange);
  return () => writerListeners.delete(onChange);
}

/** Asks for a reply to the last message of a chat or thread, while its box is empty. */
export function useSuggestedReply(chat: {
  readonly boxKey: string;
  readonly channelId: string;
  readonly parentId: string | undefined;
  readonly messages: ReadonlyArray<ChatEntry>;
}): SuggestedReply | undefined {
  const { channelId, parentId } = chat;
  const [suggested, setSuggested] = useState<{
    readonly askedFor: string;
    readonly text: string;
  }>();
  const [, setPutAwayCount] = useState(0);
  const { text, attachments, answered } = useSavedReply(chat.boxKey);
  const isWindowActive = useWindowFocus();
  const last = chat.messages.at(-1);
  const answeredId = last?.isSelf === false && !putAwayIds.has(last.id) ? last.id : undefined;
  const isBoxEmpty = text === "" && attachments.length === 0;
  const isForNewest = answered === undefined;
  const changes = useSyncExternalStore(subscribeToWriter, () => writer.changes);
  const askedFor = JSON.stringify([changes, answeredId, last?.body]);
  const isCurrentReply = suggested?.askedFor === askedFor;
  const isWanted = isWindowActive && isBoxEmpty && isForNewest && !isCurrentReply;

  useEffect(() => {
    if (!isWanted || answeredId === undefined) return undefined;
    let isCurrent = true;
    const timer = window.setTimeout(() => {
      void callDaemonRpc<SuggestedReplyView | null>("chat.suggestReply", { channelId, parentId })
        .then((reply) => {
          if (isCurrent && reply?.answersId === answeredId) {
            setSuggested({ askedFor, text: reply.text });
          }
        })
        .catch(() => undefined);
    }, ASK_DELAY_MS);
    return () => {
      isCurrent = false;
      window.clearTimeout(timer);
    };
  }, [isWanted, answeredId, askedFor, channelId, parentId]);

  if (answeredId === undefined || suggested === undefined) return undefined;
  if (!isCurrentReply || !isForNewest) return undefined;
  return {
    text: suggested.text,
    onPutAway: () => {
      putAwayIds.add(answeredId);
      setPutAwayCount((count) => count + 1);
    },
  };
}
