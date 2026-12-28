import { useEffect, useMemo, useSyncExternalStore } from "react";

import { chatDraftKey } from "./chatDelivery.ts";
import { parseSaved, subscribe } from "./draftStorage.ts";
import type { OwnLook } from "./ownLook.ts";
import {
  findWrittenPlace,
  insertMessage,
  toFailedEntry,
  toSendingEntry,
} from "./sendingMessages.ts";
import {
  forgetAccepted,
  readAccepted,
  readSendFailure,
  readUnaccepted,
  type WaitingText,
} from "./sendReply.ts";
import type { ChatEntry } from "./workspaceTypes.ts";

/** Adds the messages that were just sent and are not in what was loaded yet, in their order. */
export function useWithSending(
  messages: ReadonlyArray<ChatEntry>,
  loaded: {
    readonly channelId: string;
    readonly parentId?: string | undefined;
    readonly self: OwnLook;
    readonly askedAtMs: number;
  },
): ReadonlyArray<ChatEntry> {
  const { channelId, parentId, self, askedAtMs } = loaded;
  const draftKey = chatDraftKey(channelId, parentId);
  const waiting = useSyncExternalStore(subscribe, () => readUnaccepted(draftKey));
  const accepted = useSyncExternalStore(subscribe, () => readAccepted(draftKey));
  const failure = useSyncExternalStore(subscribe, () => readSendFailure(draftKey));
  useEffect(() => forgetAccepted(draftKey, askedAtMs), [draftKey, askedAtMs]);

  return useMemo(() => {
    const loadedBodies = new Map(messages.map((msg) => [msg.delivery?.sendId, msg.body]));
    const unaccepted = parseSaved<ReadonlyArray<WaitingText>>(waiting, []);
    const sending = [...accepted.filter((text) => text.acceptedAtMs > askedAtMs), ...unaccepted];
    let shown = messages;
    for (const text of sending) {
      const { id } = text;
      if (id === undefined) continue;
      const isHeld = text.isHeld === true && !("acceptedAtMs" in text);
      const place = isHeld ? findWrittenPlace(shown, text) : shown.length;
      const previous = shown[place - 1];
      const entry = toSendingEntry({ ...text, id }, { channelId, parentId, previous, self });
      const isLoaded = loadedBodies.has(id) && (!isHeld || loadedBodies.get(id) === entry.body);
      if (isLoaded) continue;
      const reason = failure?.id === id ? failure.reason : undefined;
      const next = isHeld ? toFailedEntry(entry, { sendId: id, reason }) : entry;
      shown = insertMessage(shown, next, place);
    }
    return shown;
  }, [messages, waiting, accepted, failure, askedAtMs, channelId, parentId, self]);
}
