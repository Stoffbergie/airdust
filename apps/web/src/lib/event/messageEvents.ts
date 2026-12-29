import { useEffect, useSyncExternalStore } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { MessageEventView } from "@airdust/contracts";

type Events = ReadonlyArray<MessageEventView>;

let known: { readonly channelId: string; readonly events: Events } | undefined;
let askedFor = "";
let shownChannelId = "";
let lastLoad: Promise<void> | undefined;
const listeners = new Set<() => void>();

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange);
  return () => listeners.delete(onChange);
}

/**
 * Reads them again, unless another conversation is shown by now. An answer that was overtaken by a
 * newer question waits for that one.
 */
function load(channelId: string): Promise<void> {
  if (channelId !== shownChannelId) return Promise.resolve();
  const current: Promise<void> = callDaemonRpc<Events>("calendar.listMessageEvents", { channelId })
    .then((events) => {
      if (lastLoad !== current) return lastLoad;
      known = { channelId, events };
      for (const listener of listeners) listener();
      return undefined;
    })
    .catch(() => {
      askedFor = "";
    });
  lastLoad = current;
  return current;
}

/**
 * The events that were made from the messages of a conversation. They are looked up once after
 * every change, however many messages ask, and are absent until then so that none is offered
 * twice.
 */
export function useMessageEvents(channelId: string, revision: number) {
  useEffect(() => {
    const question = `${channelId} ${String(revision)}`;
    if (askedFor === question) return;
    askedFor = question;
    shownChannelId = channelId;
    void load(channelId);
  }, [channelId, revision]);
  const events = useSyncExternalStore(subscribe, () =>
    known?.channelId === channelId ? known.events : undefined,
  );
  return { events, reload: () => load(channelId) };
}
