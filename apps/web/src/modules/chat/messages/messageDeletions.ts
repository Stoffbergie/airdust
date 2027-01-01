import { useMemo, useSyncExternalStore } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";

import type { ChatEntry } from "../../../workspace/workspaceTypes.ts";

const DELETED_TEXT = "This message was deleted.";

/** When each message was deleted. Infinity for as long as Teams or Slack did not answer. */
let deletions: ReadonlyMap<string, number> = new Map();
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function setDeletions(next: ReadonlyMap<string, number>): void {
  deletions = next;
  for (const listener of listeners) listener();
}

/** Deletes a message of the person. It leaves the window at once, and comes back when that fails. */
export async function deleteMessage(itemId: string): Promise<void> {
  setDeletions(new Map([...deletions, [itemId, Infinity]]));
  try {
    await callDaemonRpc("chat.deleteMessage", { itemId });
    setDeletions(new Map([...deletions, [itemId, performance.now()]]));
  } catch (err) {
    setDeletions(new Map([...deletions].filter(([id]) => id !== itemId)));
    throw err;
  }
}

/** Whether Teams or Slack did not answer yet whether a message was deleted. */
export function isBeingDeleted(itemId: string): boolean {
  return deletions.get(itemId) === Infinity;
}

/** A message as its conversation shows it. */
export interface ShownMessage extends ChatEntry {
  /** Set while it is being deleted. Its row stays, to say why when that fails. */
  readonly isLeaving?: true;
}

/** Whether the row of a message does not show, as it leaves nothing in its place. */
export function isHiddenMessage({ isLeaving, isDeleted }: ShownMessage): boolean {
  return isLeaving === true && isDeleted !== true;
}

/** What stands in the place of a message with replies, until the daemon says the same. */
function toDeletedPlace(msg: ChatEntry): ShownMessage {
  return {
    ...msg,
    isDeleted: true,
    body: DELETED_TEXT,
    blocks: [{ kind: "text", spans: [{ text: DELETED_TEXT }] }],
    attachments: [],
    reactions: [],
    links: [],
    edited: false,
    isLeaving: true,
  };
}

/**
 * Marks the messages that were just deleted in a conversation that was asked for before that. What
 * follows one closely starts with its author then.
 */
export function useWithDeletions(
  messages: ReadonlyArray<ChatEntry>,
  askedAtMs: number,
): ReadonlyArray<ShownMessage> {
  const deletedAtMs = useSyncExternalStore(subscribe, () => deletions);
  return useMemo(() => {
    const isLeaving = ({ id }: ChatEntry) => {
      const atMs = deletedAtMs.get(id);
      return atMs !== undefined && atMs >= askedAtMs;
    };
    if (!messages.some(isLeaving)) return messages;
    let isGroupStartGone = false;
    return messages.map((msg, index): ShownMessage => {
      const leaves = isLeaving(msg);
      if (leaves && msg.replyCount === 0) {
        isGroupStartGone ||= !msg.compact || index === 0;
        return { ...msg, isLeaving: true };
      }
      const shown = leaves ? toDeletedPlace(msg) : msg;
      const startsGroup = isGroupStartGone && msg.compact;
      isGroupStartGone = false;
      return startsGroup ? { ...shown, compact: false } : shown;
    });
  }, [messages, askedAtMs, deletedAtMs]);
}
