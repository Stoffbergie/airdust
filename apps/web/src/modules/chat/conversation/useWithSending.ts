import { useEffect, useMemo, useSyncExternalStore } from "react";

import type { ChatEntry } from "../../../workspace/workspaceTypes.ts";
import { parseSaved, subscribe } from "../../writing/drafts/draftStorage.ts";
import {
  forgetAccepted,
  readAccepted,
  readUnaccepted,
  type WaitingText,
} from "../../writing/editor/sendReply.ts";
import { chatDraftKey } from "../messages/chatDelivery.ts";
import {
  findWrittenPlace,
  insertMessage,
  toFailedEntry,
  toSendingEntry,
} from "../messages/sendingMessages.ts";
import type { OwnLook } from "../people/chatPersonContext.ts";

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
      const next = isHeld ? toFailedEntry(entry, { sendId: id, reason: text.reason }) : entry;
      shown = insertMessage(shown, next, place);
    }
    return shown;
  }, [messages, waiting, accepted, askedAtMs, channelId, parentId, self]);
}
