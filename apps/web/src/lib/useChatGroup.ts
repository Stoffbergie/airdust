// @effect-diagnostics globalDate:off
import { useEffect, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { ChatGroupView } from "@airdust/contracts";

/** The name a group is mentioned with, and where. */
export interface MentionedGroup {
  readonly channelId: string;
  readonly messageId: string;
  readonly handle: string;
  /** Has the names of all people in it looked up, and not only of those a card shows. */
  readonly isForList?: boolean | undefined;
}

interface GroupRead {
  readonly atMs: number;
  readonly answer: Promise<ChatGroupView | null>;
}

const READ_AGAIN_AFTER_MS = 10 * 60_000;

const groupReads = new Map<string, GroupRead>();

/** Asks who is in a group. An answer is kept for a while, and a failure is asked for again. */
export function readChatGroup(mentioned: MentionedGroup): Promise<ChatGroupView | null> {
  const key = `${mentioned.messageId} ${mentioned.handle} ${mentioned.isForList === true ? "list" : "card"}`;
  const known = groupReads.get(key);
  if (known !== undefined && Date.now() - known.atMs < READ_AGAIN_AFTER_MS) return known.answer;
  const answer = callDaemonRpc<ChatGroupView | null>("chat.openGroup", { ...mentioned })
    .catch(() => null)
    .then((group) => {
      if (group === null) groupReads.delete(key);
      return group;
    });
  groupReads.set(key, { atMs: Date.now(), answer });
  return answer;
}

/** Who is in a group, once its card opens. Null when nobody could say, undefined until then. */
export function useChatGroup(
  { channelId, messageId, handle, isForList }: MentionedGroup,
  isOpen: boolean,
): ChatGroupView | null | undefined {
  const [group, setGroup] = useState<ChatGroupView | null>();
  useEffect(() => {
    if (!isOpen) return undefined;
    let isCurrent = true;
    void readChatGroup({ channelId, messageId, handle, isForList }).then((next) => {
      if (isCurrent) setGroup(next);
    });
    return () => {
      isCurrent = false;
    };
  }, [isOpen, channelId, messageId, handle, isForList]);
  return group;
}
