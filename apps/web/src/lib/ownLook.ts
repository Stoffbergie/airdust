import { useEffect } from "react";

import type { ChannelDetailsView, ChannelMemberView } from "@airdust/contracts";

/** How a person looks on their messages. */
export type OwnLook = Omit<ChannelMemberView, "isSelf" | "presence" | "dmId">;

/** How the person last looked in each account, for chats they have not written in yet. */
const knownLooks = new Map<string, OwnLook>();

const NOT_KNOWN: OwnLook = { id: "", name: "You", initials: "YO", tint: "e" };

/** How the person looks on a message they write in a chat of this account. */
export function useOwnLook(accountId: string, details: ChannelDetailsView | null): OwnLook {
  const own = details?.recentWriters.find((writer) => writer.isSelf);
  useEffect(() => {
    if (own !== undefined) knownLooks.set(accountId, own);
  }, [accountId, own]);
  return own ?? knownLooks.get(accountId) ?? NOT_KNOWN;
}
