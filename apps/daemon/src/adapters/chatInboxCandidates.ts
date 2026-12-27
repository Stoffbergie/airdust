import type { AvatarTint } from "@airdust/contracts";

import { type ChatNotifyChoice, comesToInbox } from "../store/chatNotify.ts";

/** A message that may come into the inbox. */
export interface ChatInboxCandidate {
  readonly itemId: string;
  readonly threadId: string;
  readonly senderName: string;
  readonly senderInitials: string;
  readonly senderTint: AvatarTint;
  readonly createdAtMs: number;
  readonly bodyText: string;
  readonly isMention: boolean;
  readonly isSelf: boolean;
  readonly isUnread: boolean;
}

/** Picks the latest message the person wants to see in the inbox. */
export function pickInboxMessage(
  candidates: ReadonlyArray<ChatInboxCandidate>,
  containerKind: "channel" | "dm",
  start: {
    readonly connectedAtMs: number;
    readonly bringUnread: boolean;
    readonly notify: ChatNotifyChoice | undefined;
    readonly isProviderMuted?: boolean | undefined;
  },
): ChatInboxCandidate | undefined {
  let latest: ChatInboxCandidate | undefined;
  for (const cand of candidates) {
    if (cand.isSelf || !comesToInbox(cand, containerKind, start.notify, start.isProviderMuted)) {
      continue;
    }
    const isBacklog = cand.createdAtMs <= start.connectedAtMs;
    if (isBacklog && !(start.bringUnread && cand.isUnread)) continue;
    if (latest === undefined || cand.createdAtMs > latest.createdAtMs) latest = cand;
  }
  return latest;
}
